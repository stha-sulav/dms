import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const unhandledNavigation = () => {
  throw new Error("Navigation requires a browser in this fixture.");
};

const router: AppRouterInstance = {
  back: unhandledNavigation,
  forward: unhandledNavigation,
  refresh: unhandledNavigation,
  push: unhandledNavigation,
  replace: unhandledNavigation,
  prefetch: unhandledNavigation,
  bfcacheId: "offline-test",
};

export function withAppRouter(content: ReactNode) {
  return createElement(AppRouterContext.Provider, { value: router }, content);
}

export function renderWithAppRouter(content: ReactNode) {
  return renderToStaticMarkup(withAppRouter(content));
}
