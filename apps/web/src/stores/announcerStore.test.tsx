import { beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { LiveAnnouncer } from "@/components/ui/LiveAnnouncer";
import { announce, useAnnouncerStore } from "./announcerStore";
import { toast, useToastStore } from "./toastStore";

beforeEach(() => {
  useAnnouncerStore.setState({ polite: undefined, assertive: undefined });
  useToastStore.getState().clear();
});

describe("LiveAnnouncer", () => {
  it("keeps both live regions mounted before anything is said", () => {
    render(<LiveAnnouncer />);
    expect(screen.getByTestId("announcer-polite")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByTestId("announcer-assertive")).toHaveAttribute("aria-live", "assertive");
    expect(screen.getByTestId("announcer-polite")).toBeEmptyDOMElement();
  });

  it("speaks toasts: info politely, errors assertively, a title change on update", () => {
    render(<LiveAnnouncer />);
    let id = 0;
    act(() => {
      id = useToastStore
        .getState()
        .push({ tone: "info", title: "Swap submitted", description: "3 USDC → USDT" });
    });
    expect(screen.getByTestId("announcer-polite")).toHaveTextContent(
      "Swap submitted. 3 USDC → USDT",
    );
    act(() => useToastStore.getState().update(id, { tone: "success", title: "Swap confirmed" }));
    expect(screen.getByTestId("announcer-polite")).toHaveTextContent(
      "Swap confirmed. 3 USDC → USDT",
    );
    act(() => {
      toast.error("Approval not sent", "The token rejected the transfer.");
    });
    expect(screen.getByTestId("announcer-assertive")).toHaveTextContent(
      "Approval not sent. The token rejected the transfer.",
    );
  });

  it("re-announces an identical sentence as a new node", () => {
    render(<LiveAnnouncer />);
    act(() => announce("Confirmed"));
    const first = screen.getByTestId("announcer-polite").firstChild;
    act(() => announce("Confirmed"));
    expect(screen.getByTestId("announcer-polite").firstChild).not.toBe(first);
  });
});
