// Static markup shared by both entry points. Book data is rendered separately.
export function mountDashboard() {
  document.body.insertAdjacentHTML('beforeend', `
<div class="chrome" id="chrome" hidden>
  <header class="topbar">
    <h1><a id="summary-home" href="#view=summary" aria-label="HouseBooks Summary">
      <svg class="header-mark" width="28" height="24" viewBox="4 6 32 28" aria-hidden="true" focusable="false">
        <mask id="header-mark-cutout" maskUnits="userSpaceOnUse" x="4" y="6" width="32" height="28">
          <rect x="4" y="6" width="32" height="28" fill="white"/>
          <path fill="black" transform="translate(3.2 2.2) scale(.84)" d="M16 17.5h8V20h-5.5v1.5H24v6h-8V25h5.5v-1.5H16zM19 15.5h2v2h-2zM19 27.5h2v2h-2z"/>
        </mask>
        <path fill="currentColor" mask="url(#header-mark-cutout)" d="M4 17 20 8l6 3.375V8h4v5.625L36 17h-4v15H8V17z"/>
      </svg>
      HouseBooks
    </a></h1>
    <span class="dd" id="book-dd"><button class="btn book" id="book" title="Switch book"></button></span>
    <nav class="tabs">
      <button class="tab" data-view="summary">Summary</button>
      <button class="tab" data-view="txns">Transactions</button>
      <button class="tab" data-view="queue">Queue<span class="badge" id="queue-n" hidden></span></button>
      <button class="tab" data-view="cps">Counterparties</button>
      <button class="tab" data-view="accounts">Accounts</button>
      <button class="tab" data-view="tags">Tags</button>
    </nav>
    <div class="spacer"></div>
    <span class="status" id="status" role="status"></span>
    <button class="btn" id="retry-save" type="button" hidden>Retry save</button>
    <div class="dd" id="profile-dd">
      <button class="iconbtn profile-btn" id="profile" type="button" aria-label="Profile and settings" aria-controls="profile-menu" aria-expanded="false">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.25"/><path d="M5 20v-1a7 7 0 0 1 14 0v1"/></svg>
      </button>
      <div class="profile-menu" id="profile-menu" hidden>
        <div class="profile-identity" id="profile-identity" hidden>
          <strong id="profile-name"></strong>
          <span id="profile-email"></span>
        </div>
        <label class="profile-setting" for="profile-theme">Appearance
          <select id="profile-theme">
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <details class="profile-numbers">
          <summary>Number display</summary>
          <div id="profile-number-settings"></div>
        </details>
      </div>
    </div>
  </header>
  <div id="toolbar">
    <div class="controls" id="txn-controls"></div>
    <div class="chips" id="txn-chips" hidden></div>
    <div class="controls" id="sum-controls" hidden></div>
    <div class="controls" id="cp-controls" hidden></div>
    <div class="controls" id="queue-controls" hidden></div>
    <div class="chips" id="queue-chips" hidden></div>
    <div class="controls" id="account-controls" hidden></div>
  </div>
</div>

<section id="view-txns"><div class="tablewrap ledger" id="txn-table"></div></section>
<section id="view-summary" class="summary" hidden><div class="tablewrap" id="sum-table"></div></section>
<section id="view-queue" class="queue" hidden><div class="tablewrap ledger" id="queue-list"></div></section>
<section id="view-accounts" class="accounts" hidden><div class="tablewrap" id="acct-list"></div></section>
<section id="view-tags" class="tag-directory" hidden>
  <h2>Consultations <span class="count" id="consultant-count"></span></h2>
  <table aria-label="Consultations"><thead><tr><th>Person</th><th>Discuss !</th><th>Discussed</th></tr></thead><tbody id="consultant-rows"></tbody></table>
  <header><h2>Tags <span class="count" id="tag-count"></span></h2><button type="button" class="btn" data-tag-action="add">+ Add tag</button></header>
  <table aria-label="Tags"><thead><tr><th>Tag</th><th>Description</th><th>Transactions</th><th>Attention</th><th aria-label="Actions"></th></tr></thead><tbody id="tag-rows"></tbody></table>
</section>
<dialog class="book-access tag-editor" id="tag-editor" aria-labelledby="tag-title">
  <form id="tag-form">
    <h2 id="tag-title"></h2>
    <fieldset>
      <div id="tag-inputs">
        <label>Name<input name="tagLabel" required autocomplete="off"></label>
        <label>Description <small>(optional)</small><input name="description" autocomplete="off"></label>
        <label class="tag-check"><input type="checkbox" name="attention"> Needs attention !</label>
      </div>
      <p id="tag-delete-message" hidden></p>
      <p id="tag-error" role="alert"></p>
      <footer><button type="button" class="btn quiet" id="tag-cancel">Cancel</button><button class="btn" type="submit" id="tag-submit">Save</button></footer>
    </fieldset>
  </form>
</dialog>
<section id="view-cps" class="cps" hidden><div class="tablewrap" id="cp-list"></div></section>

<aside id="detail-pane" aria-labelledby="detail-title" hidden>
  <header><span id="detail-title"></span><button type="button" id="detail-close" class="btn quiet" aria-label="Close details">Close ×</button></header>
  <button type="button" id="detail-back" hidden></button>
  <div id="detail-content"></div>
</aside>
<div id="selbar" class="selbar" hidden></div>
<div id="pop" class="pop" hidden></div>
<div id="toast" class="toast" hidden></div>
<div id="tip" class="tip" hidden></div>
`);
}
