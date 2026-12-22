import React from 'react';

/** Covers the app until the stored mails are decrypted. Styles live in index.html. */
export const BootScreen: React.FC<{failed: boolean}> = ({failed}) => (
  <div className="boot" role="status">
    <img src="/icon.svg" alt="" />
    <div className="boot-name">FokusMail</div>
    {failed ? (
      <>
        <p className="boot-note">Deine gespeicherten Mails konnten nicht geladen werden.</p>
        <button type="button" className="boot-retry" onClick={() => window.location.reload()}>
          Erneut versuchen
        </button>
      </>
    ) : (
      <div className="boot-bar" />
    )}
  </div>
);
