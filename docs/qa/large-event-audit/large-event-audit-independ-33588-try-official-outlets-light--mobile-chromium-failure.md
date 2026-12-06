# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: large-event-audit.spec.ts >> independent drawn final upset and consolation, dropped completion response retry, official outlets (light)
- Location: e2e/large-event-audit.spec.ts:426:3

# Error details

```
Error: expect(received).toEqual(expected) // deep equality

- Expected  - 1
+ Received  + 1

  Array [
    "Quarterfinals",
    "Semifinals",
-   "Final",
+   "Semifinals",
  ]
```

# Test source

```ts
  398 |     const metrics = { mode: "private synthetic fixture API, not production latency", project: testInfo.project.name, viewport, sampleSizePerMetric: 3, conditions: "Local Vite preview at 127.0.0.1:3000; Chromium /usr/bin/chromium; two independent newContext sessions; 15ms delay per intercepted API request; synthetic EventSource trigger followed by actual live-state fetch; no network throttling; reduced motion; host acknowledgment excludes server persistence; pairing measurement starts at Publish bracket click and ends at visible participant assignment without refresh", hostResultAcknowledgmentMs: ack, publicationClickToParticipantDisplayMs: publishDisplay };
  399 |     console.log("LARGE_EVENT_FIXTURE_METRICS", JSON.stringify(metrics));
  400 |     fs.writeFileSync(path.join(evidenceDir, `${testInfo.project.name}-100-player-latency-samples.json`), JSON.stringify(metrics, null, 2) + "\n");
  401 |     await testInfo.attach("latency-conditions-and-samples", { body: JSON.stringify(metrics, null, 2), contentType: "application/json" });
  402 |   });
  403 | });
  404 | 
  405 | /** Independent fixture starts at the final to audit completion even if the UI's
  406 |  * earlier progression fails. Swiss/quarter/semi history is synthetic engine data;
  407 |  * drawn final/consolation score and advancing-player actions are actual host UI. */
  408 | function finalRoundFixture(): DirectorState {
  409 |   const swiss = largeEventSwissFixture(16, 5);
  410 |   const published = publishLargeEventBracket(swiss, getQualificationPreview(swiss, 8));
  411 |   if (!published.applied) throw new Error(published.reason);
  412 |   const state = clone(published.state);
  413 |   const seeds = state.bracketPublication!.playerIds;
  414 |   const favorites = (games: Game[]) => games.map(game => ({ ...game, result: (seeds.indexOf(game.whiteId) < seeds.indexOf(game.blackId) ? "1-0" : "0-1") as Result }));
  415 |   const quarter = state.rounds[state.rounds.length - 1]; quarter.games = favorites(quarter.games); quarter.status = "completed";
  416 |   const semiGames = favorites(generateEliminationNextRound(quarter.games, state.players, 7));
  417 |   state.rounds.push({ number: 7, status: "completed", games: semiGames });
  418 |   const final = generateEliminationNextRound(semiGames, state.players, 8);
  419 |   const consolation = generateThirdPlaceGame(semiGames, state.players, 8)!;
  420 |   state.rounds.push({ number: 8, status: "in_progress", games: [...final, consolation] });
  421 |   state.currentRound = 8; state.totalRounds = 8; state.elimRoundLabelText = "Final";
  422 |   return state;
  423 | }
  424 | 
  425 | for (const theme of ["light", "dark"]) {
  426 |   test(`independent drawn final upset and consolation, dropped completion response retry, official outlets (${theme})`, async ({ browser }, testInfo) => {
  427 |     test.setTimeout(90_000);
  428 |     const viewport = testInfo.project.name.includes("mobile") ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
  429 |     const api = new FixtureApi(finalRoundFixture());
  430 |     const host = await session(browser, api, true, viewport, theme);
  431 |     const participant = await session(browser, api, false, viewport, theme);
  432 |     try {
  433 |       await hostOpen(host.page, api);
  434 |       const final = clone(currentGames(api).find(game => !game.isThirdPlace)!);
  435 |       const consolation = clone(currentGames(api).find(game => game.isThirdPlace)!);
  436 |       await participant.page.goto(playUrl(api, consolation.whiteId));
  437 |       await expect(participant.page.locator("body")).toContainText(/Third-place|Third.Place/i);
  438 |       await boardResult(host.page, api, final, "½-½");
  439 |       await boardResult(host.page, api, consolation, "½-½");
  440 |       await participant.page.goto(playUrl(api, final.whiteId));
  441 |       await expect(participant.page.getByRole("heading", { name: "Tiebreak required" })).toBeVisible();
  442 |       await host.page.reload();
  443 |       await expect(host.page.getByRole("region", { name: `Tiebreak for Board ${final.board}`, exact: true }).first()).toContainText("Both players remain");
  444 |       await screenshot(participant.page, `${testInfo.project.name}-${theme}-unresolved-draw-final-participant.png`);
  445 |       const champion = final.blackId; // Swiss seed #2 upsets seed #1 after recorded draw.
  446 |       const third = consolation.blackId; // Deliberately choose the less favored semifinal loser.
  447 |       await resolve(host.page, api, final, champion);
  448 |       api.dropNextCompletion = true; // The actual host auto-finalizes on the final resolution.
  449 |       await resolve(host.page, api, consolation, third);
  450 |       const official = getLargeEventOfficialResults(api.state);
  451 |       expect(official.placements.map(row => row.playerId)).toEqual([champion, final.whiteId, third, consolation.whiteId]);
  452 |       await participant.page.goto(playUrl(api, consolation.whiteId));
  453 |       await expect(participant.page.locator("body")).toContainText("You finished #4");
  454 |       await screenshot(participant.page, `${testInfo.project.name}-${theme}-consolation-loss-official-fourth-place.png`);
  455 |       await expect(host.page.getByRole("button", { name: "Retry finalization", exact: true })).toBeVisible();
  456 |       expect(api.announcements).toHaveLength(1);
  457 |       await host.page.getByRole("button", { name: "Retry finalization", exact: true }).click();
  458 |       await expect(host.page).toHaveURL(new RegExp(`/tournament/${api.state.tournamentId}/results`));
  459 |       expect(api.announcements).toHaveLength(1);
  460 |       expect(api.state.officialResults?.placements).toEqual(official.placements);
  461 |       expect(api.announcements[0].podium.map((row: any) => row.playerId)).toEqual([champion, final.whiteId, third]);
  462 |       expect(api.captures.filter(capture => capture.pathname.endsWith("/end"))).toHaveLength(2);
  463 |       expect(api.captures.filter(capture => capture.pathname.includes("tournament-complete"))).toHaveLength(0);
  464 |       await participant.page.goto(playUrl(api, champion));
  465 |       await expect(participant.page.locator("body")).toContainText("You finished #1");
  466 |       await screenshot(participant.page, `${testInfo.project.name}-${theme}-final-podium-participant-official-champion.png`);
  467 |       await participant.page.goto(`/tournament/${api.state.tournamentId}/results`);
  468 |       await expect(participant.page.getByText("Champion", { exact: true })).toBeVisible();
  469 |       await expect(participant.page.getByText("Swiss qualification history", { exact: true })).toBeVisible();
  470 |       const rankRows = await participant.page.locator("table tbody tr").evaluateAll(rows => rows.slice(0, 3).map(row => row.textContent));
  471 |       for (let index = 0; index < 3; index++) expect(rankRows[index]).toContain(nameOf(api, official.placements[index].playerId));
  472 |       await screenshot(participant.page, `${testInfo.project.name}-${theme}-final-podium-drawn-final-upset-consolation.png`);
  473 |       const podiumIds = official.placements.slice(0, 3).map(row => row.playerId);
  474 |       await hostOpen(host.page, api);
  475 |       await home(host.page);
  476 |       const banner = host.page.getByTestId("tournament-completion-banner");
  477 |       await expect(banner).toBeVisible();
  478 |       const bannerIds = await banner.getByRole("button", { name: /^Edit Test Player \d+$/ }).evaluateAll((buttons, players) => buttons.map(button => players.find(player => `Edit ${player.name}` === button.getAttribute("aria-label"))?.id ?? null), api.state.players.map(({ id, name }) => ({ id, name })));
  479 |       expect(bannerIds).toEqual(podiumIds); // Exact three names in official order; no Swiss/cumulative leader substituted.
  480 |       const bannerNames = await banner.locator("span").evaluateAll((spans, names) => spans.map(span => span.textContent?.trim()).filter(text => names.includes(text ?? "")), api.state.players.map(player => player.name));
  481 |       expect(bannerNames).toEqual(podiumIds.map(id => nameOf(api, id)));
  482 |       // Report must consume the hydrated full state, not recompute Swiss/cumulative rank.
  483 |       await host.page.goto(`/tournament/${api.state.tournamentId}/report`);
  484 |       await expect(host.page.getByRole("tab", { name: "Cross-Table", exact: true })).toBeVisible();
  485 |       await host.page.getByRole("tab", { name: "Cross-Table", exact: true }).click();
  486 |       expect(await firstThreeTableIds(host.page, "Player cross-table results", api)).toEqual(podiumIds);
  487 |       // Entirely new anonymous context: no director state, registry, or prior hydration.
  488 |       const publicPrint = await session(browser, api, false, viewport, theme, true);
  489 |       try {
  490 |         await publicPrint.page.goto(`/tournament/${api.state.tournamentId}/print`);
  491 |         expect(await publicPrint.page.evaluate(id => ({ director: localStorage.getItem("otb-director-sessions-v1"), state: localStorage.getItem(`otb-director-state-v3-${id}`), registry: localStorage.getItem("otb-tournament-registry-v1") }), api.state.tournamentId)).toEqual({ director: null, state: null, registry: null });
  492 |         await publicPrint.page.getByRole("button", { name: /Standings/ }).click();
  493 |         expect(await firstThreeTableIds(publicPrint.page, "Tournament standings", api)).toEqual(podiumIds);
  494 |         await publicPrint.page.getByRole("button", { name: /Bracket/ }).click();
  495 |         const bracket = publicPrint.page.locator(".print-section").filter({ has: publicPrint.page.getByRole("heading", { name: "Elimination Bracket", exact: true }) });
  496 |         await expect(bracket).toContainText("3 elimination rounds");
  497 |         const stageLabels = await bracket.locator("span.inline-block").allTextContents();
> 498 |         expect(stageLabels.map(label => label.trim())).toEqual(["Quarterfinals", "Semifinals", "Final"]);
      |                                                        ^ Error: expect(received).toEqual(expected) // deep equality
  499 |         const quarterColumn = bracket.getByText("Quarterfinals", { exact: true }).locator("../..");
  500 |         const quarterIds = await quarterColumn.locator("span").evaluateAll((spans, players) => spans.flatMap(span => { const player = players.find(player => player.name === span.textContent?.trim()); return player ? [player.id] : []; }), api.state.players.map(({ id, name }) => ({ id, name })));
  501 |         const firstKnockout = api.state.rounds.find(round => round.number === api.state.swissRounds! + 1)!;
  502 |         expect(quarterIds).toEqual(firstKnockout.games.flatMap(game => [game.whiteId, game.blackId]));
  503 |         expect(api.captures.some(capture => capture.pathname === `/api/public/tournament/${api.state.tournamentId}` && capture.status === 200)).toBe(true);
  504 |         await testInfo.attach("official-outlet-identities", { body: JSON.stringify({ podiumIds, bannerIds, bannerNames, firstKnockoutRound: firstKnockout.number, swissRoundsExcluded: api.state.swissRounds, quarterIds, stageLabels, publicPrintStorage: "no registry/director state/session" }, null, 2), contentType: "application/json" });
  505 |       } finally { await publicPrint.context.close(); }
  506 |       await testInfo.attach("completion-fixture-captured-payloads", { body: JSON.stringify({ limitation: "Club feed/push payload is the server projection helper captured in fixture memory; real DB/feed insertion and push transport not executed", official, announcements: api.announcements, captures: api.captures }, null, 2), contentType: "application/json" });
  507 |     } finally { await host.context.close(); await participant.context.close(); }
  508 |   });
  509 | }
  510 | 
  511 | test("normal standard Swiss and pre-existing demo entry checks, intercepted APIs only", async ({ browser }, testInfo) => {
  512 |   test.setTimeout(60_000);
  513 |   const viewport = testInfo.project.name.includes("mobile") ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
  514 |   const state = pendingSwiss(8); state.format = "swiss"; state.tournamentId = "qa-private-standard-swiss"; delete state.elimPhase;
  515 |   const api = new FixtureApi(state); const host = await session(browser, api, true, viewport);
  516 |   try {
  517 |     await hostOpen(host.page, api);
  518 |     const game = clone(currentGames(api)[0]); await boardResult(host.page, api, game, "1-0");
  519 |     for (const other of clone(currentGames(api).slice(1))) await boardResult(host.page, api, other, "1-0");
  520 |     await nextRound(host.page, api); expect(api.state.format).toBe("swiss");
  521 |     await host.page.goto("/tournament/otb-demo-2026/manage");
  522 |     await expect(host.page.getByRole("heading", { name: "OTB!! Open 2026", exact: true })).toBeVisible();
  523 |     await expect(host.page.locator('[id^="board-card-"]').first()).toBeVisible();
  524 |     await host.page.goto("/tournament/otb-demo-2026/report"); await host.page.getByRole("tab", { name: "Cross-Table" }).click();
  525 |     await expect(host.page.getByRole("table", { name: "Player cross-table results" })).toBeVisible();
  526 |     await host.page.goto("/tournament/otb-demo-2026/print"); await host.page.getByRole("button", { name: /Wall Chart/ }).click();
  527 |     await expect(host.page.getByRole("table", { name: "Tournament wall chart" })).toBeVisible();
  528 |     expect(api.captures.filter(capture => capture.method !== "GET" && capture.pathname.includes("otb-demo-2026"))).toHaveLength(0);
  529 |   } finally { await host.context.close(); }
  530 | });
  531 | 
  532 | test("dropped bracket publication response retains reviewed IDs and retries one committed bracket", async ({ browser }, testInfo) => {
  533 |   test.setTimeout(45_000);
  534 |   const viewport = testInfo.project.name.includes("mobile") ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
  535 |   const api = new FixtureApi(largeEventSwissFixture(16, 5));
  536 |   const host = await session(browser, api, true, viewport);
  537 |   const participant = await session(browser, api, false, viewport);
  538 |   try {
  539 |     await hostOpen(host.page, api);
  540 |     const expected = getQualificationPreview(api.state, 8).playerIds;
  541 |     await participant.page.goto(playUrl(api, expected[0]));
  542 |     await expect(participant.page.getByRole("heading", { name: "Awaiting bracket" })).toBeVisible();
  543 |     const dialog = await review(host.page);
  544 |     api.dropNextPublication = true;
  545 |     await dialog.getByRole("button", { name: "Publish bracket", exact: true }).click();
  546 |     await expect(dialog.getByRole("alert")).toContainText("could not be confirmed by the server");
  547 |     await expect(dialog.locator("tbody tr[data-seed]")).toHaveCount(8);
  548 |     expect(api.state.bracketPublication?.playerIds).toEqual(expected);
  549 |     await dialog.getByRole("button", { name: "Publish bracket", exact: true }).click();
  550 |     await expect(dialog).toBeHidden();
  551 |     expect(api.state.rounds).toHaveLength(6);
  552 |     expect(api.state.bracketPublication?.playerIds).toEqual(expected);
  553 |     await participant.page.reload();
  554 |     await expect(participant.page.getByRole("heading", { name: "Awaiting bracket" })).toHaveCount(0);
  555 |     await expect(participant.page.locator("body")).toContainText(/Board|Quarterfinal/);
  556 |     expect(await participant.page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
  557 |     await testInfo.attach("dropped-publication-captured-puts", { body: JSON.stringify(api.captures.filter(capture => capture.method === "PUT"), null, 2), contentType: "application/json" });
  558 |   } finally { await host.context.close(); await participant.context.close(); }
  559 | });
  560 | 
```