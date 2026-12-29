import mentionSound from "../assets/sounds/mention.mp3";
import messageSound from "../assets/sounds/message.mp3";

// shortcut: every open tab plays the sound, share a lock between tabs if people keep several open
export function playNotificationSound(isMention: boolean): void {
  // Browsers block sound until the user has clicked or typed on the page once
  void new Audio(isMention ? mentionSound : messageSound).play()?.catch(() => {});
}
