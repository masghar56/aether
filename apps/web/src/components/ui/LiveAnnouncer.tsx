import { useAnnouncerStore } from "@/stores/announcerStore";

/**
 * Two visually hidden live regions (polite + assertive), mounted once by the shell. Each new
 * message is a new keyed node, so repeating the same sentence is announced again.
 */
export function LiveAnnouncer() {
  const { polite, assertive } = useAnnouncerStore();
  return (
    <div className="sr-only">
      <div role="status" aria-live="polite" aria-atomic="true" data-testid="announcer-polite">
        {polite && <p key={polite.id}>{polite.text}</p>}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" data-testid="announcer-assertive">
        {assertive && <p key={assertive.id}>{assertive.text}</p>}
      </div>
    </div>
  );
}
