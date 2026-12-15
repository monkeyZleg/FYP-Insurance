"use client";

import { useEffect, type ReactNode } from "react";
import { toast } from "@/components/ui/toast";

/** Show a shadcn toast (top-right). Errors stay a little longer so they can be read. */
export const notify = {
  success: (title: ReactNode, description?: ReactNode) => toast.add({ type: "success", title, description }),
  info: (title: ReactNode, description?: ReactNode) => toast.add({ type: "info", title, description }),
  warning: (title: ReactNode, description?: ReactNode) => toast.add({ type: "warning", title, description, timeout: 8000 }),
  error: (title: ReactNode, description?: ReactNode) => toast.add({ type: "error", title, description, timeout: 8000 }),
};

/**
 * Toast an error message held in state whenever it changes to a non-empty value.
 * Pages already clear their error before each attempt, so a repeat failure toasts again.
 */
export function useErrorToast(message: string | null | undefined, title: ReactNode = "Something went wrong") {
  useEffect(() => {
    if (message) notify.error(title, message);
    // The title is a constant per call site; only a new message should toast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message]);
}
