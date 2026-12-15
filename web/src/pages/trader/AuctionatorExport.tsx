import { useId, useState } from 'react';
import { AUCTIONATOR_LIST } from './auctionator.ts';

/**
 * The buy tips as text to paste into Auctionator. The text is always on show, ready to select:
 * the site is often opened over plain http on the home network, where browsers give no clipboard.
 */
export function AuctionatorExport({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const id = useId();
  const canCopy = typeof navigator !== 'undefined' && navigator.clipboard !== undefined;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      setCopied('no');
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
          setCopied(null);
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
              <button type="button" className="btn" onClick={copy}>
                Copy
              </button>
              <span role="status" className="muted">
                {copied === 'yes' ? 'Copied.' : copied === 'no' ? 'Couldn’t copy: select the text and copy it instead.' : ''}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
