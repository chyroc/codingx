import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import "./styles.css";

if (import.meta.env.DEV) {
  void import("./perf").then((perf) => perf.startRendererPerf()).catch(() => {});
}

const Wrapper = import.meta.env.VITE_NO_STRICT_MODE ? React.Fragment : React.StrictMode;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <Wrapper>
    <App />
  </Wrapper>
);
