import Image from "next/image";
import { ThemeSelect } from "@/shared/components/theme-select";
import { buttonVariants } from "@/shared/components/ui/button";

export default function Home() {
  return (
    <div className="flex flex-col flex-1 items-center justify-center bg-background font-sans">
      <main className="flex flex-1 w-full max-w-3xl flex-col items-center justify-between py-32 px-16 bg-card text-card-foreground sm:items-start">
        <Image
          className="dark:invert h-5 w-[100px]"
          src="/next.svg"
          alt="Next.js logo"
          width={100}
          height={20}
          priority
        />
        <div className="flex flex-col items-center gap-6 text-center sm:items-start sm:text-left">
          <h1 className="max-w-xs text-dms-h1 tracking-tight">
            To get started, edit the{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-dms-secondary">
              page.tsx
            </code>{" "}
            file.
          </h1>
          <p className="max-w-md text-dms-body text-muted-foreground">
            Looking for a starting point or more instructions? Head over to{" "}
            <a
              href="https://vercel.com/templates?framework=next.js&utm_source=create-next-app&utm_medium=appdir-template-tw&utm_campaign=create-next-app"
              className="font-medium text-foreground underline underline-offset-4"
            >
              Templates
            </a>{" "}
            or the{" "}
            <a
              href="https://nextjs.org/learn?utm_source=create-next-app&utm_medium=appdir-template-tw&utm_campaign=create-next-app"
              className="font-medium text-foreground underline underline-offset-4"
            >
              Learning
            </a>{" "}
            center.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <a
            className={buttonVariants({
              size: "action",
              className: "w-full sm:w-auto",
            })}
            aria-label="Deploy Now (opens in a new tab)"
            href="https://vercel.com/new?utm_source=create-next-app&utm_medium=appdir-template-tw&utm_campaign=create-next-app"
            rel="noopener noreferrer"
            target="_blank"
          >
            <Image
              className="h-[14px] w-4 invert dark:invert-0"
              src="/vercel.svg"
              alt="Vercel logomark"
              width={16}
              height={14}
            />
            Deploy Now
          </a>
          <a
            className={buttonVariants({
              variant: "outline",
              size: "action",
              className: "w-full sm:w-auto",
            })}
            aria-label="Documentation (opens in a new tab)"
            href="https://nextjs.org/docs?utm_source=create-next-app&utm_medium=appdir-template-tw&utm_campaign=create-next-app"
            rel="noopener noreferrer"
            target="_blank"
          >
            Documentation
          </a>
        </div>
        <ThemeSelect />
      </main>
    </div>
  );
}
