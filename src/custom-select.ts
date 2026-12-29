/**
 * Lightweight, zero-dependency custom dropdown that upgrades native <select> elements
 * into sleek rounded dark menus matching TruePrint's studio UI, while keeping the
 * underlying <select> completely synchronized (value, options, change events, i18n).
 */

interface CustomSelectInstance {
  select: HTMLSelectElement;
  trigger: HTMLButtonElement;
  labelEl: HTMLSpanElement;
  close: () => void;
  sync: () => void;
}

const instances: CustomSelectInstance[] = [];
let openMenuEl: HTMLDivElement | null = null;
let openInstance: CustomSelectInstance | null = null;

function closeActiveMenu() {
  if (openMenuEl) {
    openMenuEl.remove();
    openMenuEl = null;
  }
  if (openInstance) {
    openInstance.trigger.classList.remove("open");
    openInstance.trigger.setAttribute("aria-expanded", "false");
    openInstance = null;
  }
}

document.addEventListener("pointerdown", (e) => {
  if (!openMenuEl || !openInstance) return;
  const target = e.target as Node;
  if (!openMenuEl.contains(target) && !openInstance.trigger.contains(target)) {
    closeActiveMenu();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && openMenuEl) {
    closeActiveMenu();
  }
});

window.addEventListener("resize", closeActiveMenu);

function openMenuFor(inst: CustomSelectInstance) {
  if (openInstance === inst) {
    closeActiveMenu();
    return;
  }
  closeActiveMenu();

  const { select, trigger } = inst;
  const rect = trigger.getBoundingClientRect();

  const menu = document.createElement("div");
  menu.className = "tp-select-menu";
  menu.setAttribute("role", "listbox");

  const options = Array.from(select.options);
  for (const opt of options) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "tp-select-option";
    const isSelected = opt.value === select.value;
    if (isSelected) item.classList.add("selected");

    const textSpan = document.createElement("span");
    textSpan.className = "tp-select-option-text";
    textSpan.textContent = opt.textContent ?? "";

    const checkSpan = document.createElement("span");
    checkSpan.className = "tp-select-option-check";
    checkSpan.textContent = isSelected ? "✓" : "";

    item.appendChild(textSpan);
    item.appendChild(checkSpan);

    item.addEventListener("click", () => {
      if (select.value !== opt.value) {
        select.value = opt.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      inst.sync();
      closeActiveMenu();
    });

    menu.appendChild(item);
  }

  document.body.appendChild(menu);

  // Position smartly (flip upward if not enough space below)
  const menuWidth = Math.max(rect.width, 190);
  const maxAllowedHeight = 270;
  const spaceBelow = window.innerHeight - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;
  const maxHeight = Math.min(maxAllowedHeight, openUpward ? spaceAbove : spaceBelow);

  menu.style.width = `${Math.min(menuWidth, window.innerWidth - 20)}px`;
  menu.style.maxHeight = `${Math.max(110, maxHeight)}px`;

  const left = Math.min(rect.left, window.innerWidth - menu.offsetWidth - 10);
  menu.style.left = `${Math.max(10, left)}px`;

  if (openUpward) {
    menu.style.bottom = `${window.innerHeight - rect.top + 6}px`;
  } else {
    menu.style.top = `${rect.bottom + 6}px`;
  }

  // Scroll active item into view
  const activeEl = menu.querySelector<HTMLElement>(".tp-select-option.selected");
  if (activeEl) {
    activeEl.scrollIntoView({ block: "nearest" });
  }

  trigger.classList.add("open");
  trigger.setAttribute("aria-expanded", "true");
  openMenuEl = menu;
  openInstance = inst;
}

export function upgradeAllSelects() {
  const selects = document.querySelectorAll<HTMLSelectElement>("select");
  selects.forEach((select) => {
    if (select.dataset.tpUpgraded === "1") return;
    select.dataset.tpUpgraded = "1";

    const wrapper = document.createElement("div");
    wrapper.className = "tp-select-wrap";
    select.parentNode?.insertBefore(wrapper, select);
    wrapper.appendChild(select);
    select.classList.add("tp-select-native-hidden");

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "tp-select-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");

    const labelEl = document.createElement("span");
    labelEl.className = "tp-select-label";

    const chevron = document.createElement("span");
    chevron.className = "tp-select-chevron";
    chevron.innerHTML = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    trigger.appendChild(labelEl);
    trigger.appendChild(chevron);
    wrapper.appendChild(trigger);

    const inst: CustomSelectInstance = {
      select,
      trigger,
      labelEl,
      close: closeActiveMenu,
      sync: () => {
        const selected = select.options[select.selectedIndex];
        labelEl.textContent = selected ? selected.textContent ?? "" : "";
        trigger.title = labelEl.textContent;
      },
    };

    trigger.addEventListener("click", () => openMenuFor(inst));
    select.addEventListener("change", inst.sync);

    // Auto-sync whenever options or option text change (capabilities load or i18n switch)
    const observer = new MutationObserver(() => inst.sync());
    observer.observe(select, { childList: true, subtree: true, characterData: true });

    // Also intercept programmatic `.value = ...` updates
    const protoDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
    if (protoDesc?.get && protoDesc?.set) {
      Object.defineProperty(select, "value", {
        get() {
          return protoDesc.get!.call(this);
        },
        set(val: string) {
          protoDesc.set!.call(this, val);
          inst.sync();
        },
      });
    }

    inst.sync();
    instances.push(inst);
  });

  // Close open menu if inspector scrolls
  const scrollContainer = document.querySelector(".inspector-scroll");
  scrollContainer?.addEventListener("scroll", closeActiveMenu, { passive: true });
}

export function syncAllCustomSelects() {
  for (const inst of instances) {
    inst.sync();
  }
}
