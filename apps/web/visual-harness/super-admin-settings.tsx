import { createRoot } from "react-dom/client";
import SettingsPage from "../src/app/super-admin/configuracoes/page";
import { FeedbackProvider } from "../src/components/feedback/FeedbackSystem";
import "./fixture.css";
import "../src/app/globals.css";
createRoot(document.getElementById("root")!).render(<FeedbackProvider><SettingsPage/></FeedbackProvider>);
