/** Practice mode belongs to one browser tab and ends when it closes or the person signs out. */
const KEY = "practice_company";
export const inPractice = () => sessionStorage.getItem(KEY) === "1";
export const practiceHeader = (): Record<string, string> => (inPractice() ? { "X-Practice-Company": "1" } : {});
export const forgetPractice = () => sessionStorage.removeItem(KEY);

/** A full load, so nothing from the other company can stay on screen. */
export function enterPractice() {
  sessionStorage.setItem(KEY, "1");
  window.location.assign("/");
}
export function leavePractice(to = "/") {
  forgetPractice();
  window.location.assign(to);
}
