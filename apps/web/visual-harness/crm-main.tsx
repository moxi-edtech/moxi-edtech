import React from "react";
import { createRoot } from "react-dom/client";
import InternalCrm from "../src/components/super-admin/InternalCrm";
import "./fixture.css";
import "../src/app/globals.css";
createRoot(document.getElementById("root")!).render(<main className="p-4"><InternalCrm/></main>);
