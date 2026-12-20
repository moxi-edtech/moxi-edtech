import React from "react";
import {createRoot} from "react-dom/client";
import Page from "../src/app/onboarding/acompanhar/[token]/page";
import SchoolIntakeReview from "../src/components/super-admin/SchoolIntakeReview";
import "./fixture.css";
import "../src/app/globals.css";
const q=new URLSearchParams(location.search);
const params=Promise.resolve({token:q.get("token")??"AAAA-BBBB-CCCC"});
createRoot(document.getElementById("root")!).render(<React.Suspense fallback={<p>A carregar…</p>}>{q.get("admin")==="1"?<main className="p-4"><SchoolIntakeReview id="20000000-0000-4000-8000-000000000001" onReviewed={()=>{}}/></main>:<Page params={params}/>}</React.Suspense>);
