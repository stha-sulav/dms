"use client";

import { createContext, type ReactNode, useContext, useState } from "react";

type RecoveryHandoff = { email: string; resendAt: number };

const VerificationEmailContext = createContext<{
  registrationEmail: string;
  setRegistrationEmail: (email: string) => void;
  recoveryHandoff: RecoveryHandoff | undefined;
  setRecoveryHandoff: (handoff: RecoveryHandoff | undefined) => void;
} | null>(null);

export function VerificationEmailProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [registrationEmail, setRegistrationEmail] = useState("");
  const [recoveryHandoff, setRecoveryHandoff] = useState<RecoveryHandoff>();

  return (
    <VerificationEmailContext
      value={{
        registrationEmail,
        setRegistrationEmail,
        recoveryHandoff,
        setRecoveryHandoff,
      }}
    >
      {children}
    </VerificationEmailContext>
  );
}

export function useVerificationEmail() {
  const context = useContext(VerificationEmailContext);
  if (!context)
    throw new Error("The auth layout must provide verification email state.");
  return context;
}
