// The robot on the desktop (desktop-mate.ps1) does what the agents do: before an app is opened or closed, or a button
// is pressed, he is told, runs there, and answers when he has his hand on it. Nothing waits long for him: without the
// theme (or when he is slow) the step goes on by itself.
let send = () => {}, here = () => false, next = 1;
const waiting = new Map();

/** broadcast(event) reaches the theme; themeOpen() says whether one is connected. */
export function initRobot(broadcast, themeOpen) { send = broadcast; here = themeOpen; }

/**
 * what: 'open', 'close' or 'press'; name: what it is called; hwnd: the window; box: [x, y, w, h] in screen pixels.
 * Resolves when he is there, or after ms.
 */
export function robot(what, name, { hwnd, box, ms = 900 } = {}) {
  if (!here()) return Promise.resolve(false);
  const id = next++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { waiting.delete(id); resolve(false); }, ms);
    waiting.set(id, () => { clearTimeout(timer); waiting.delete(id); resolve(true); });
    send({ type: 'robot', id, do: what, name: String(name || '').slice(0, 40), hwnd, box });
  });
}
/** The theme says he is there. */
export function robotThere(id) { waiting.get(Number(id))?.(); }
