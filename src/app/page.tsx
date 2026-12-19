import type { Metadata } from "next";
import { LandingPage } from "@/features/landing/components/landing-page";

export const metadata: Metadata = {
  title: "Diabetes Management System",
};

export default function Home() {
  return <LandingPage />;
}
