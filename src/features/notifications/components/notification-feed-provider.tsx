"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { renewSessionAction } from "@/features/auth/server/session-actions";
import type {
  NotificationChange,
  NotificationFeed,
} from "../notification-feed";
import { startNotificationPolling } from "../notification-polling";
import { changeNotification } from "../server/notification-actions";

type FeedContext = {
  feed: NotificationFeed | null;
  isLoading: boolean;
  isChanging: boolean;
  error: "unavailable" | "denied" | null;
  refresh: () => void;
  watchInbox: (page: number) => () => void;
  change: (change: NotificationChange) => Promise<boolean>;
};

const Context = createContext<FeedContext | null>(null);

export function useNotificationFeed() {
  const context = useContext(Context);
  if (!context) throw new Error("Notification feed provider is missing.");
  return context;
}

export function NotificationFeedProvider({
  enabled,
  initialFeed,
  children,
}: {
  enabled: boolean;
  initialFeed: NotificationFeed | null;
  children: ReactNode;
}) {
  const [feed, setFeed] = useState(initialFeed);
  const [isLoading, setIsLoading] = useState(false);
  const [isChanging, setIsChanging] = useState(false);
  const [error, setError] = useState<FeedContext["error"]>(
    initialFeed ? null : "unavailable",
  );
  const inboxPage = useRef<number | undefined>(undefined);
  const poll = useRef<ReturnType<typeof startNotificationPolling> | null>(null);
  const changing = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    const polling = startNotificationPolling(
      async (signal) => {
        const page = inboxPage.current;
        const url = page
          ? `/api/notifications?page=${page}`
          : "/api/notifications";
        const fetchFeed = () => fetch(url, { cache: "no-store", signal });
        setIsLoading(true);
        try {
          let response = await fetchFeed();
          if (response.status === 401) {
            const { status } = await response.json();
            if (status === "renewable" && !signal.aborted) {
              const result = await renewSessionAction();
              if (result === "unavailable")
                throw new Error("Session renewal unavailable.");
              if (result === "authenticated") response = await fetchFeed();
            }
          }
          if (signal.aborted) return;
          if (response.status === 401 || response.status === 403) {
            setFeed(null);
            setError("denied");
            return;
          }
          if (!response.ok) throw new Error("Notification request failed.");
          const updated: NotificationFeed = await response.json();
          if (signal.aborted) return;
          setFeed(updated);
          setError(null);
        } catch {
          if (!signal.aborted) {
            setError((previous) =>
              previous === "denied" ? previous : "unavailable",
            );
          }
        } finally {
          if (!signal.aborted) setIsLoading(false);
        }
      },
      document,
      window,
    );
    poll.current = polling;
    if (inboxPage.current) polling.refresh();
    return () => {
      polling.stop();
      poll.current = null;
    };
  }, [enabled]);

  const refresh = useCallback(() => poll.current?.refresh(), []);
  const watchInbox = useCallback((page: number) => {
    inboxPage.current = page;
    poll.current?.refreshAfterActive();
    return () => {
      if (inboxPage.current === page) inboxPage.current = undefined;
    };
  }, []);
  const change = async (input: NotificationChange) => {
    if (changing.current) return false;
    changing.current = true;
    setIsChanging(true);
    try {
      const updated = await changeNotification(input);
      if (updated) poll.current?.refreshAfterActive();
      return updated;
    } catch {
      return false;
    } finally {
      changing.current = false;
      setIsChanging(false);
    }
  };

  return (
    <Context.Provider
      value={{
        feed,
        isLoading,
        isChanging,
        error,
        refresh,
        watchInbox,
        change,
      }}
    >
      {children}
    </Context.Provider>
  );
}
