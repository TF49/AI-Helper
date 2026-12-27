import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AuthProvider } from "./lib/useAuth";
import { ThemeProvider } from "./components/theme-provider";
import { clientTelemetry } from "./lib/clientTelemetry";
import "./index.css";
import "./svip.css";

// 启动客户端全量遥测与故障自检上报 (自动动态读取当前安装包真实版本)
void clientTelemetry.init();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AuthProvider>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </AuthProvider>
  </React.StrictMode>,
);
