// HTML queues the close event. A second import can reopen the same
// dialog before the first event runs; only its own close may settle it.
const pendingChoices = new WeakMap();

export function chooseInDialog(dialog, signal) {
  if (signal?.aborted) return Promise.resolve("cancel");
  pendingChoices.get(dialog)?.();
  dialog.returnValue = "";
  dialog.showModal();
  dialog.scrollTop = 0;
  return new Promise(resolve => {
    const finish = value => {
      pendingChoices.delete(dialog);
      signal?.removeEventListener("abort", cancel);
      dialog.removeEventListener("close", closed);
      if (dialog.open) dialog.close(value);
      resolve(value);
    };
    const cancel = () => finish("cancel");
    const closed = () => {
      if (!dialog.open) finish(dialog.returnValue);
    };
    pendingChoices.set(dialog, cancel);
    signal?.addEventListener("abort", cancel, { once: true });
    dialog.addEventListener("close", closed);
    if (signal?.aborted) cancel();
  });
}
