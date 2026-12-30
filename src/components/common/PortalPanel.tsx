'use client';

import React, { useEffect, useState } from 'react';

function PanelNotice({ retry, message }: { retry?: () => void; message: string }) {
  return (
    <div role="alert" className="mx-auto my-12 max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-700">
      <p>{message}</p>
      <div className="mt-4 flex justify-center gap-4">
        {retry && <button type="button" onClick={retry} className="rounded-md bg-slate-900 px-4 py-2 text-white">Try again</button>}
        <button type="button" className="underline" onClick={() => window.location.reload()}>Reload page</button>
      </div>
    </div>
  );
}

export function PanelLoading({ error, retry }: { error?: Error | null; retry?: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 12000);
    return () => window.clearTimeout(timer);
  }, []);
  if (error || slow) {
    return <PanelNotice message={error ? 'This section could not load. Reload the page if the site has just been updated.' : 'This section is taking longer than expected.'}
      retry={retry && (() => { setSlow(false); retry(); })} />;
  }
  return <div role="status" className="flex h-60 items-center justify-center gap-3 text-sm text-slate-600">
    <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-200 border-t-slate-700" />Loading section…
  </div>;
}

// A failed panel should leave the rest of the dashboard and its navigation usable.
export class PortalPanel extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    return this.state.failed
      ? <PanelNotice message="We couldn’t display this section." retry={() => this.setState({ failed: false })} />
      : this.props.children;
  }
}
