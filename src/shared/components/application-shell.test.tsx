import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import AuthLayout from "@/app/(auth)/layout";
import LoginPage from "@/app/(auth)/login/page";
import Home from "@/app/page";
import { ApplicationShell } from "./application-shell";
import { renderWithAppRouter } from "./route-button-test-support";
import { ThemeProvider } from "./theme-provider";

test("the themed application shell has a focusable skip target and omits empty landmarks", () => {
  const markup = renderToStaticMarkup(
    <ThemeProvider>
      <ApplicationShell>
        <h1>Example page</h1>
      </ApplicationShell>
    </ThemeProvider>,
  );

  assert.match(markup, /dms-theme/);
  assert.match(markup, /href="#main-content">Skip to main content<\/a>/);
  assert.equal(markup.match(/<main\b/g)?.length, 1);
  assert.match(
    markup,
    /<main\b[^>]*id="main-content"[^>]*tabindex="-1"><h1>Example page<\/h1>/,
  );
  assert.doesNotMatch(markup, /<(header|aside|nav)\b/);
});

test("the skip link comes before the sidebar, header, and main content", () => {
  const markup = renderToStaticMarkup(
    <ApplicationShell
      sidebar={
        <nav aria-label="Example navigation">
          <a href="/account">Account</a>
        </nav>
      }
      header={<span>Example header</span>}
    >
      <h1>Example page</h1>
    </ApplicationShell>,
  );

  assert.match(
    markup,
    /href="#main-content".*<nav aria-label="Example navigation">.*<\/nav>.*<header\b[^>]*><span>Example header<\/span><\/header>.*<main\b/,
  );
});

test("the home and login pages use their own main landmarks", () => {
  const home = renderToStaticMarkup(<Home />);
  const login = renderWithAppRouter(
    <AuthLayout>
      <LoginPage />
    </AuthLayout>,
  );

  for (const markup of [home, login]) {
    assert.equal(markup.match(/<main\b/g)?.length, 1);
    assert.doesNotMatch(markup, /main-content|Skip to main content/);
    assert.doesNotMatch(
      markup,
      /workspace navigation|Patient bottom navigation|Collapse sidebar|Account menu for|aria-label="Breadcrumb"/,
    );
  }
  assert.match(home, /Appearance/);
  assert.match(login, /Sign in/);
});
