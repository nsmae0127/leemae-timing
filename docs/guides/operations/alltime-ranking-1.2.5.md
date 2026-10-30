# All-time full-list patch — 1.2.5

Status: built for manual upload/review/release. No console upload or release was
performed by the agent. Replaces the unreleased 1.2.4 test bundle `20260917-24`.

## Problem and fix

The 1.2.4 implementation attached `onScroll` to the ranking list, but its
unbounded parent layout allowed the document to scroll instead. Reproduction in
the browser showed list clientHeight = scrollHeight = 6608 px; scrolling to rank
100 never requested offset 100. Earlier Redis and unit tests missed this UI path.

At the operator's request, 1.2.5 removes scroll-triggered loading entirely.
Entering all-time rankings automatically fetches all server pages and displays
the complete list once ready. The server still limits each response to 100 rows;
there is no total-ranker cap. Refresh and reconnect/bootstrap use the same full
load. Tab changes cancel stale results and stop fetching further pages. Failed
requests surface an error; invalid/nonadvancing cursors cannot loop indefinitely.
Daily, weekly, monthly, reward policy and visual layout are unchanged.

## Artifact

- `Local/AppsInToss/Releases/leemae-timing-v1.2.5-alltime-full-list.ait`
- App version 1.2.5; SDK 3.4.0; production profile
- SHA-256 `4bdcbb348122877b45e5521167e2d4af881d69d19bd63c87352361f26d347459`
- 621287 bytes, 17 entries
- Embedded deployment ID `01a0ad05-ac73-74ff-b0de-2ad4f448fa5c`
- Production server remains `20260917T012725Z-c95c1162895e-clean`; no redeploy.

Release note:

> 통산 랭킹에서 모든 랭커를 처음부터 확인할 수 있도록 개선했어요.

## Validation

- TypeScript, production build and artifact profile checks passed.
- 37 client test files, 311 tests passed. New tests cover eager 237-player loading,
  cancellation on tab/refresh change, later-page failure, single-page completion,
  and nonadvancing cursors.
- Actual app and WebSocket client exercised in a browser against a local fixture
  containing 132 synthetic players. Before any scroll: 132 rendered rows, last
  rank 132. Scrolling shows the final row. Server restart/reconnect and ranking
  refresh both restore 132 rows without requiring scrolling.
- Physical Toss device testing is performed by the operator using this new file.
- The 1.2.4 immutable artifact is retained solely as superseded test evidence.
