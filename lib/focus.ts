/** For `onCloseAutoFocus`. A menu hands the focus back a moment after it closed. Someone who is already somewhere else by then, such as in a search box, keeps their place. */
export function keepFocus(event: Event) {
  const now = document.activeElement;
  if (now && now !== document.body && !(event.currentTarget instanceof Node && event.currentTarget.contains(now))) event.preventDefault();
}
