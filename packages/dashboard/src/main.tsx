import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { startAppearance } from "./boot";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./styles.css";

startAppearance();

const client = new QueryClient({ defaultOptions: { queries: { staleTime: 1000, refetchOnWindowFocus: true } } });

const root = document.getElementById("root");
if (root === null) throw new Error("missing #root");

createRoot(root).render(
  <React.StrictMode>
    <ErrorBoundary resetKey="application" fullPage>
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
