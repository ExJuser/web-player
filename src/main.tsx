import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { DialogStackProvider } from "./ModalDialog";
import "./styles.css";
import "./responsive.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DialogStackProvider>
      <App />
    </DialogStackProvider>
  </StrictMode>,
);
