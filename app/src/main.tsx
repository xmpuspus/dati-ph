import "@fontsource/b612/400.css";
import "@fontsource/b612/700.css";
import "@fontsource/b612-mono/400.css";
import "@fontsource/covered-by-your-grace/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Safe } from "./components/Safe";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Safe>
      <App />
    </Safe>
  </StrictMode>,
);
