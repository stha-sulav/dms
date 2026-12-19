import {
  ArrowRight,
  Bell,
  BookOpen,
  ChevronDown,
  ClipboardList,
  Droplet,
  Footprints,
  HeartPulse,
  type LucideIcon,
  MessageSquareText,
  Pill,
  Salad,
  ShieldCheck,
  Stethoscope,
  UserRound,
  Utensils,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { ThemeSelect } from "@/shared/components/theme-select";
import { buttonVariants } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";

/** buttonVariants does not merge conflicting classes; cn lets later ones win. */
const button = (...args: Parameters<typeof buttonVariants>) =>
  cn(buttonVariants(...args));

type Tone = "primary" | "amber" | "sky" | "success";

const TONE: Record<Tone, string> = {
  primary: "bg-primary-soft text-primary-soft-foreground",
  amber: "bg-tint-amber text-tint-amber-foreground",
  sky: "bg-tint-sky text-tint-sky-foreground",
  success: "bg-success-soft text-success-foreground",
};

type Item = { icon: LucideIcon; title: string; text: string; tone: Tone };

const FEATURES: Item[] = [
  {
    icon: Droplet,
    title: "Blood Glucose",
    text: "Log readings in mg/dL with their meal context and follow your trend over time.",
    tone: "primary",
  },
  {
    icon: Utensils,
    title: "Meal Tracking",
    text: "Record what you eat, with portions and nutrients, in a few seconds.",
    tone: "success",
  },
  {
    icon: Footprints,
    title: "Exercise",
    text: "Keep a log of your activity and how long you spent on it.",
    tone: "amber",
  },
  {
    icon: Pill,
    title: "Medication adherence",
    text: "Mark each dose as taken, missed or skipped and see your weekly summary.",
    tone: "sky",
  },
  {
    icon: ClipboardList,
    title: "Prescriptions",
    text: "Doctors issue prescriptions that patients can view at any time.",
    tone: "primary",
  },
  {
    icon: Salad,
    title: "Diet Plans",
    text: "Nutritionists write meal plans that patients follow day by day.",
    tone: "success",
  },
  {
    icon: MessageSquareText,
    title: "Medical Feedback",
    text: "Doctors leave notes and feedback on your records.",
    tone: "sky",
  },
  {
    icon: BookOpen,
    title: "Education",
    text: "Read articles on living well with diabetes.",
    tone: "amber",
  },
  {
    icon: Bell,
    title: "Notifications",
    text: "Get notified when your care team shares something new.",
    tone: "primary",
  },
];

type FeatureGroupData = { audience: string; title: string; items: Item[] };

/** FEATURES is ordered: four patient tools, three care team tools, two shared. */
const FEATURE_GROUPS: FeatureGroupData[] = [
  {
    audience: "For patients",
    title: "Track your day",
    items: FEATURES.slice(0, 4),
  },
  {
    audience: "From your doctor and nutritionist",
    title: "Care from your team",
    items: FEATURES.slice(4, 7),
  },
  {
    audience: "For everyone",
    title: "Stay informed",
    items: FEATURES.slice(7),
  },
];

const STEPS: Item[] = [
  {
    icon: UserRound,
    title: "Create your account",
    text: "Register as a patient, verify your email and complete your health profile.",
    tone: "primary",
  },
  {
    icon: Droplet,
    title: "Log your daily health",
    text: "Record glucose, meals, exercise and doses from your dashboard.",
    tone: "sky",
  },
  {
    icon: Stethoscope,
    title: "Work with your care team",
    text: "Your assigned doctor and nutritionist review your records and share plans.",
    tone: "success",
  },
];

const ROLES: Item[] = [
  {
    icon: UserRound,
    title: "Patient",
    text: "Glucose tracking, meal logging, exercise tracking and medication adherence.",
    tone: "primary",
  },
  {
    icon: Stethoscope,
    title: "Doctor",
    text: "Assigned patient monitoring, prescriptions and medical feedback.",
    tone: "sky",
  },
  {
    icon: Salad,
    title: "Nutritionist",
    text: "Diet plans and dietary recommendations for assigned patients.",
    tone: "success",
  },
  {
    icon: ShieldCheck,
    title: "Admin",
    text: "User management, care assignments and educational content.",
    tone: "amber",
  },
];

const FAQS = [
  {
    question: "Who can create an account?",
    answer:
      "Anyone can register as a patient. Doctor, nutritionist and admin accounts are created by an administrator.",
  },
  {
    question: "Who can see my health records?",
    answer:
      "Only you and the doctor or nutritionist an administrator assigns to you can view your records.",
  },
  {
    question: "Does the system give medical advice?",
    answer:
      "No. It helps you record your health and share it with your care team. It does not diagnose or recommend doses. Always follow your care team's advice.",
  },
];

const NAV = [
  { href: "#features", label: "Features" },
  { href: "#how-it-works", label: "How it works" },
  { href: "#care-team", label: "Care team" },
  { href: "#faq", label: "FAQ" },
];

const ACCOUNT_LINKS = [
  { href: "/login", label: "Sign in" },
  { href: "/register", label: "Create account" },
  { href: "/verify-email", label: "Verify email" },
  { href: "/forgot-password", label: "Forgot password" },
];

function Brand() {
  return (
    <span className="flex items-center gap-2.5">
      <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
        <HeartPulse aria-hidden="true" className="size-5" />
      </span>
      <span className="font-bold font-heading text-base tracking-tight">
        DMS
        <span className="sr-only"> Diabetes Management System</span>
      </span>
    </span>
  );
}

function IconTile({
  icon: Icon,
  tone,
  className,
}: {
  icon: LucideIcon;
  tone: Tone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "grid size-11 shrink-0 place-items-center rounded-xl",
        TONE[tone],
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-5" />
    </span>
  );
}

function SectionHeading({
  title,
  text,
  centered,
}: {
  title: string;
  text: string;
  centered?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex max-w-2xl flex-col gap-2",
        centered && "mx-auto text-center",
      )}
    >
      <h2 className="text-balance font-bold font-heading text-[1.75rem] leading-9 tracking-tight lg:text-4xl lg:leading-[2.75rem]">
        {title}
      </h2>
      <p className="text-pretty text-muted-foreground">{text}</p>
    </div>
  );
}

function Section({
  id,
  muted,
  narrow,
  children,
}: {
  id?: string;
  muted?: boolean;
  narrow?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-16 border-b py-12 lg:py-[4.5rem]",
        muted ? "bg-primary-soft/20" : "bg-card",
      )}
    >
      <div
        className={cn(
          "mx-auto flex flex-col gap-8 px-4 sm:px-6",
          narrow ? "max-w-3xl" : "max-w-7xl",
        )}
      >
        {children}
      </div>
    </section>
  );
}

function Card({ item }: { item: Item }) {
  return (
    <article className="flex h-full flex-col gap-4 rounded-2xl border bg-card p-6 shadow-card">
      <IconTile icon={item.icon} tone={item.tone} />
      <h3 className="font-heading font-semibold text-dms-h3">{item.title}</h3>
      <p className="text-pretty text-muted-foreground text-sm leading-6">
        {item.text}
      </p>
    </article>
  );
}

function CardGrid({
  items,
  className,
  ordered,
}: {
  items: Item[];
  className: string;
  ordered?: boolean;
}) {
  const List = ordered ? "ol" : "ul";
  return (
    <List className={cn("grid gap-6", className)}>
      {items.map((item) => (
        <li key={item.title}>
          <Card item={item} />
        </li>
      ))}
    </List>
  );
}

function FloatingCard({
  icon,
  tone,
  caption,
  title,
  className,
}: {
  icon: LucideIcon;
  tone: Tone;
  caption: string;
  title: string;
  className: string;
}) {
  return (
    <div
      className={cn(
        "absolute hidden items-center gap-3 rounded-xl border bg-card p-3 pe-5 shadow-raised sm:flex",
        className,
      )}
    >
      <IconTile icon={icon} tone={tone} className="size-10" />
      <div>
        <p className="font-medium text-muted-foreground text-xs">{caption}</p>
        <p className="font-heading font-semibold text-sm">{title}</p>
      </div>
    </div>
  );
}

/** Hero photo from the design mockup, saved under public/. */
const HERO_PHOTO = "/hero-patient.jpg";

function HeroPhoto() {
  return (
    <div className="relative">
      <div className="overflow-hidden rounded-3xl border bg-muted shadow-raised">
        <Image
          alt="Patient checking her blood glucose on her phone at home"
          className="aspect-[4/3] h-auto w-full object-cover"
          fetchPriority="high"
          height={480}
          loading="eager"
          sizes="(min-width: 1024px) 50vw, 100vw"
          src={HERO_PHOTO}
          width={640}
        />
      </div>
      <FloatingCard
        icon={Salad}
        tone="success"
        caption="New from your nutritionist"
        title="Diet Plans"
        className="-right-3 top-6"
      />
      <FloatingCard
        icon={Droplet}
        tone="primary"
        caption="Reading logged"
        title="Blood Glucose"
        className="-bottom-6 left-6"
      />
    </div>
  );
}

function FeatureRow({ item, tinted }: { item: Item; tinted?: boolean }) {
  return (
    <li className="flex gap-4">
      <IconTile
        icon={item.icon}
        tone={item.tone}
        className={tinted ? "bg-card text-primary shadow-card" : ""}
      />
      <div className="min-w-0">
        <h4 className="font-heading font-semibold">{item.title}</h4>
        <p className="mt-1 text-pretty text-muted-foreground text-sm leading-6">
          {item.text}
        </p>
      </div>
    </li>
  );
}

function FeatureGroup({
  group,
  tinted,
  className,
  headerClassName,
  listClassName,
}: {
  group: FeatureGroupData;
  /** Light mint panel, matching the hero background. */
  tinted?: boolean;
  className?: string;
  headerClassName?: string;
  listClassName?: string;
}) {
  return (
    <article
      className={cn(
        "flex flex-col gap-8 rounded-3xl border p-6 shadow-card sm:p-8",
        tinted ? "border-primary/15 bg-primary-soft/25" : "bg-card",
        className,
      )}
    >
      <div className={headerClassName}>
        <p className="font-semibold text-primary text-sm">{group.audience}</p>
        <h3 className="mt-1 font-bold font-heading text-2xl tracking-tight">
          {group.title}
        </h3>
      </div>
      <ul className={cn("grid gap-6", listClassName)}>
        {group.items.map((item) => (
          <FeatureRow key={item.title} item={item} tinted={tinted} />
        ))}
      </ul>
    </article>
  );
}

function FeaturesSection() {
  const [tracking, care, shared] = FEATURE_GROUPS;
  return (
    <Section id="features">
      <h2 className="text-balance font-bold font-heading text-[1.75rem] leading-9 tracking-tight lg:text-4xl lg:leading-[2.75rem]">
        Everything you need{" "}
        <span className="text-primary">for daily diabetes care</span>
      </h2>
      <div className="grid gap-6 lg:grid-cols-12">
        <FeatureGroup
          group={tracking}
          tinted
          className="lg:col-span-7"
          listClassName="sm:grid-cols-2 sm:gap-x-8"
        />
        <FeatureGroup group={care} className="lg:col-span-5" />
        <FeatureGroup
          group={shared}
          className="lg:col-span-12 lg:flex-row lg:items-center lg:gap-12"
          headerClassName="lg:w-1/3 lg:shrink-0"
          listClassName="flex-1 sm:grid-cols-2 sm:gap-x-8"
        />
      </div>
    </Section>
  );
}

function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="rounded-lg">
          <Brand />
        </Link>
        <nav
          aria-label="Page sections"
          className="hidden items-center gap-8 lg:flex"
        >
          {NAV.map(({ href, label }) => (
            <a
              key={href}
              href={href}
              className="font-medium text-muted-foreground text-sm transition-colors hover:text-foreground"
            >
              {label}
            </a>
          ))}
        </nav>
        <Link href="/login" className={button({ size: "action" })}>
          Sign in
        </Link>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="border-b bg-primary-soft/20">
      <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 pt-10 pb-14 sm:px-6 lg:grid-cols-[1.3fr_1fr] lg:pt-12 lg:pb-20">
        <div className="flex flex-col gap-6">
          <span className="inline-flex items-center gap-2 self-start rounded-full border border-primary/20 bg-card px-3 py-1 font-semibold text-primary text-xs shadow-card">
            <HeartPulse aria-hidden="true" className="size-4" />
            Diabetes Management System
          </span>
          <h1 className="text-balance font-bold font-heading text-[2.25rem] leading-[1.12] tracking-tight sm:text-5xl lg:text-wrap lg:text-[2.375rem] xl:text-5xl">
            Take control of your diabetes,{" "}
            <span className="block text-primary">live a healthier life.</span>
          </h1>
          <p className="max-w-2xl text-pretty text-lg text-muted-foreground leading-relaxed">
            Track blood glucose, meals, exercise and medication, follow your
            prescriptions and diet plans, and stay connected with your doctor
            and nutritionist in one place. Only you and the care team assigned
            to you can see your records.
          </p>
          <a
            href="#how-it-works"
            className={button({
              size: "action",
              className: "self-start px-6 shadow-card",
            })}
          >
            See how it works
            <ArrowRight aria-hidden="true" />
          </a>
        </div>
        <HeroPhoto />
      </div>
    </section>
  );
}

function Faq() {
  return (
    <Section id="faq" muted narrow>
      <SectionHeading
        centered
        title="Frequently asked questions"
        text="Answers about accounts, privacy and what the system does."
      />
      <div className="flex flex-col gap-4">
        {FAQS.map(({ question, answer }, index) => (
          <details
            key={question}
            open={index === 0}
            className="group rounded-xl border bg-card shadow-card"
          >
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-xl px-6 py-4 font-heading font-semibold [&::-webkit-details-marker]:hidden">
              {question}
              <ChevronDown
                aria-hidden="true"
                className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
              />
            </summary>
            <p className="px-6 pb-5 text-muted-foreground text-sm leading-6">
              {answer}
            </p>
          </details>
        ))}
      </div>
    </Section>
  );
}

function CallToAction() {
  return (
    <section className="bg-card py-12 lg:py-[4.5rem]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-primary p-8 text-primary-foreground lg:flex-row lg:items-center lg:p-12">
          <div className="flex max-w-xl flex-col gap-2">
            <h2 className="font-bold font-heading text-[1.75rem] leading-9 tracking-tight">
              Ready for calmer, clearer diabetes care?
            </h2>
            <p className="text-primary-foreground/85">
              Create your patient account and start tracking your daily health
              today.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/register"
              className={button({
                variant: "outline",
                size: "action",
                className:
                  "border-transparent bg-card px-6 text-foreground hover:bg-card/90 hover:text-foreground",
              })}
            >
              Create account
            </Link>
            <Link
              href="/login"
              className={button({
                size: "action",
                className:
                  "border border-primary-foreground/40 px-6 hover:bg-primary-foreground/10",
              })}
            >
              Sign in
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function SiteFooter() {
  return (
    <footer className="border-t bg-card">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-12">
        <div className="flex flex-col gap-4 md:col-span-5">
          <Brand />
          <p className="max-w-xs text-muted-foreground text-sm leading-6">
            Diabetes tracking, care team communication and education in one
            place.
          </p>
        </div>
        <nav
          aria-label="Footer sections"
          className="flex flex-col gap-2 text-sm md:col-span-3"
        >
          <h2 className="font-heading font-semibold">Explore</h2>
          {NAV.map(({ href, label }) => (
            <a
              key={href}
              href={href}
              className="text-muted-foreground hover:text-foreground"
            >
              {label}
            </a>
          ))}
        </nav>
        <nav
          aria-label="Account"
          className="flex flex-col gap-2 text-sm md:col-span-4"
        >
          <h2 className="font-heading font-semibold">Account</h2>
          {ACCOUNT_LINKS.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              className="text-muted-foreground hover:text-foreground"
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 border-t px-4 py-6 sm:flex-row sm:items-center sm:px-6">
        <p className="text-muted-foreground text-sm">
          © 2026 Diabetes Management System
        </p>
        <ThemeSelect />
      </div>
    </footer>
  );
}

export function LandingPage() {
  return (
    <div className="flex flex-1 flex-col bg-background">
      <SiteHeader />
      <main className="flex-1">
        <Hero />
        <FeaturesSection />
        <Section id="how-it-works" muted>
          <SectionHeading
            title="How it works"
            text="Three steps from your first log to coordinated care."
          />
          <CardGrid items={STEPS} className="md:grid-cols-3" ordered />
        </Section>
        <Section id="care-team">
          <SectionHeading
            title="One system for your whole care team"
            text="Each person signs in to a workspace made for their role."
          />
          <CardGrid items={ROLES} className="sm:grid-cols-2 lg:grid-cols-4" />
        </Section>
        <Faq />
        <CallToAction />
      </main>
      <SiteFooter />
    </div>
  );
}
