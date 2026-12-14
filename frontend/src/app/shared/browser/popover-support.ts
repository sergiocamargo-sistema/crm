/** Verifica API e seletor juntos, sem deixar SyntaxError escapar em navegadores antigos. */
export function supportsNativePopover(document: Document): boolean {
  const element = document.createElement('div');
  if (typeof element.showPopover !== 'function' || typeof element.hidePopover !== 'function')
    return false;
  try {
    element.matches(':popover-open');
    return true;
  } catch {
    return false;
  }
}
