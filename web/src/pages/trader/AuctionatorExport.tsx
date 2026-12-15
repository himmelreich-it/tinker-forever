import { useId, useState } from 'react';
import { AUCTIONATOR_LIST } from './auctionator.ts';

/**
 * The buy tips as text to paste into Auctionator. The text is always on show, ready to select:
 * the site is often opened over plain http on the home network, where browsers give no clipboard.
 */
export function AuctionatorExport({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  // Which text the last copy was of: the page reloads the tips every few minutes.
  const [copy, setCopy] = useState<{ text: string; ok: boolean } | null>(null);
  const copied = copy?.text === text ? copy.ok : null;
  const id = useId();
  const canCopy = typeof navigator !== 'undefined' && navigator.clipboard !== undefined;
  const toClipboard = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopy({ text, ok: true });
    } catch {
      setCopy({ text, ok: false });
    }
  };
  return (
    <>
      <button
        type="button"
        className="btn"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen(!open);
          setCopy(null);
        }}
      >
        Auctionator list
      </button>
      {open ? (
        <div id={id} className="export">
          <label className="field">
            Paste this into Auctionator
            <textarea className="in" readOnly rows={3} value={text} onFocus={(e) => e.currentTarget.select()} />
          </label>
          <p className="muted">
            In the auction house, open Auctionator's Shopping tab, choose Import and paste. It fills the list “{AUCTIONATOR_LIST}” with each
            item, the most to pay and how many to buy, replacing what the list had.
          </p>
          {canCopy ? (
            <div className="group">
              <button type="button" className="btn" onClick={toClipboard}>
                Copy
              </button>
              <span role="status" className="muted">
                {copied === true ? 'Copied.' : copied === false ? 'Couldn’t copy: select the text and copy it instead.' : ''}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
