import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { start } from "./app.js";

const root = document.getElementById("app");

if (root !== null) {
  void start(
    {
      invoke: (command) => invoke(command),
      listen: async (handler) => {
        await listen("arise:status", (event) => handler(event.payload));
      },
    },
    {
      show: (html) => {
        root.innerHTML = html;
      },
      onAction: (handler) => {
        root.addEventListener("click", (event) => {
          const target = event.target;
          if (target instanceof HTMLElement && target.dataset["action"] !== undefined) handler(target.dataset["action"]);
        });
      },
    },
  );
}
