import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { ToastHost } from "./parts.tsx";

createRoot(document.getElementById("root")!).render(
  <ToastHost>
    <App />
  </ToastHost>,
);
