import assert from 'node:assert/strict';

export async function candidateReviewJourney(page, check, { workspace, prefix, review, canonical }) {
  const ok = (name, condition) => {
    check(name, Boolean(condition));
    assert(condition, name);
  };
  const root = '/w/' + workspace;
  await page.goto(root + '/staff/prioritization');
  await page.getByLabel('Search candidates').fill(prefix);
  const candidates = page.getByRole('list', { name: 'Feature candidates' });
  const row = title => candidates.getByRole('listitem').filter({ has: page.getByRole('link', { name: title, exact: true }) });
  const candidate = row(review.candidate.title);
  const other = row(review.other.title);
  await candidate.getByText('Rank 1', { exact: true }).waitFor();
  await other.getByText('Rank 2', { exact: true }).waitFor();
  ok('rice-impact-effort-and-workings', await candidate.getByText(/100 × 2 × 80% ÷ 4/).isVisible()
    && await candidate.getByText('40', { exact: true }).isVisible()
    && await candidate.getByText(/4 person-weeks/).isVisible()
    && await other.getByText('9', { exact: true }).isVisible());
  ok('valid-zero-is-ranked', await row(review.zero.title).getByText('0', { exact: true }).isVisible());

  await other.getByRole('button', { name: 'Edit score for ' + review.other.title }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel(/Reach/).fill('900');
  await form.getByLabel(/Effort/).fill('0');
  await form.getByRole('button', { name: 'Save score' }).click();
  await form.getByRole('alert').getByText(/Effort|effort/).waitFor();
  ok('zero-effort-rejected', await form.isVisible());
  await form.getByLabel(/Effort/).fill('5');
  await form.getByRole('button', { name: 'Save score' }).click();
  await other.getByText('Rank 1', { exact: true }).waitFor();
  ok('recomputed-after-save', await other.getByText('90', { exact: true }).isVisible());
  await page.reload();
  await other.getByText('Rank 1', { exact: true }).waitFor();
  ok('rank-and-values-persist', await other.getByText(/900 × 1 × 50% ÷ 5/).isVisible());

  await candidate.getByRole('link', { name: review.candidate.title }).click();
  await page.getByText('3 distinct sources', { exact: false }).waitFor();
  const source = page.getByRole('link', { name: review.first.title, exact: true });
  ok('evidence-links-to-original', await source.getAttribute('href') === root + '/staff/post/' + review.first.id);
  ok('support-channel-and-reference', await page.getByText(review.observation.summary, { exact: true }).isVisible()
    && await page.getByText(review.observation.sourceReference, { exact: true }).isVisible());
  await page.getByRole('button', { name: 'Unlink ' + review.observation.summary }).click();
  await page.getByText('2 distinct sources', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Link support observation', exact: true }).click();
  await form.getByLabel('Search support observations').fill(review.observation.summary);
  await form.getByRole('button', { name: 'Link ' + review.observation.summary, exact: true }).click();
  await form.getByRole('button', { name: 'Done' }).click();
  await page.getByText('3 distinct sources', { exact: false }).waitFor();
  await page.reload();
  await page.getByText('3 distinct sources', { exact: false }).waitFor();
  ok('independent-sources-restored-after-reload', await source.isVisible() && await page.getByText(review.observation.summary, { exact: true }).isVisible());
  ok('staff-page-fits-viewport', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await page.goto(root + '/changelog/' + review.release.id);
  await page.getByRole('link', { name: review.first.title, exact: true }).waitFor();
  ok('release-links-public-request-without-evidence', await page.getByText(review.observation.summary, { exact: true }).count() === 0);

  if (canonical) {
    await page.goto(root + '/staff/post/' + canonical.id);
    await page.getByRole('button', { name: 'Edit triage' }).click();
    await form.getByRole('combobox', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Planned', exact: true }).click();
    const count = form.getByText('2 eligible voters.', { exact: true });
    await count.waitFor();
    ok('merged-status-email-preview-counts-only-eligible-voters', await count.isVisible());
    await form.getByRole('button', { name: 'Cancel' }).click();
  }
}

export async function checkHostedCandidateReview({ origin, cookie, ...fixture }) {
  const runtime = '/certification-browser/probe.mjs';
  const { verifyBrowser } = await import(runtime);
  return verifyBrowser({ origin, cookie, scenario: 'echo-paid-usability-review' },
    (page, check) => candidateReviewJourney(page, check, fixture));
}
