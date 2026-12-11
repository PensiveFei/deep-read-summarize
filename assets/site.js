const formatPicker = document.querySelector("[data-format-picker]");

if (formatPicker) {
  const tabs = Array.from(formatPicker.querySelectorAll('[role="tab"]'));
  const panels = tabs.map((tab) => document.getElementById(tab.getAttribute("aria-controls")));

  function selectFormat(index) {
    tabs.forEach((tab, position) => {
      const selected = position === index;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[position].hidden = !selected;
    });
  }

  if (tabs.length && panels.every(Boolean)) {
    tabs.forEach((tab, index) => {
      const panel = panels[index];
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      panel.tabIndex = 0;
      tab.addEventListener("click", () => selectFormat(index));
      tab.addEventListener("keydown", (event) => {
        const reachable = {
          ArrowLeft: (index + tabs.length - 1) % tabs.length,
          ArrowRight: (index + 1) % tabs.length,
          Home: 0,
          End: tabs.length - 1,
        };
        if (!Object.hasOwn(reachable, event.key)) return;
        event.preventDefault();
        const next = reachable[event.key];
        selectFormat(next);
        tabs[next].focus();
      });
    });
    selectFormat(0);
    formatPicker.hidden = false;
  }
}

const copyButton = document.querySelector("[data-copy]");
const copyStatus = document.querySelector("[data-copy-status]");

if (copyButton && copyStatus && navigator.clipboard?.writeText) {
  const command = document.getElementById(copyButton.dataset.copy);
  if (command) {
    copyButton.hidden = false;
    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(command.textContent.trim());
        copyStatus.textContent = "已复制安装命令。";
      } catch {
        copyStatus.textContent = "请选中文字手动复制安装命令。";
      }
      copyStatus.hidden = false;
    });
  }
}

const artDialog = document.querySelector("[data-art-dialog]");

if (artDialog?.showModal) {
  const artImage = artDialog.querySelector("img");
  let opener;

  document.querySelectorAll("[data-art]").forEach((link) => {
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      opener = link;
      artImage.alt = link.querySelector("img").alt;
      artImage.src = link.href;
      artDialog.showModal();
    });
  });

  artDialog.addEventListener("click", (event) => {
    if (event.target === artDialog) artDialog.close();
  });
  artDialog.addEventListener("close", () => {
    opener?.focus();
  });
}
