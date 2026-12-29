'use client';

import Link from 'next/link';
import { Pencil, Search, Settings2 } from 'lucide-react';
import { PageHeading } from './app-shell';
import { useState, type FormEvent } from 'react';
import type { CandidateRanking, CandidateScore, PrioritizationSettings, RankedCandidate } from '../lib/echo/candidate-model';
import { Closing, Empty, Loading, Modal, NoticeBox, PageNav, send, useAction, useData } from './echo-ui';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

function impactName(score: CandidateScore) {
  return score.settings.impactScale.find(level => level.value === score.impact)?.label;
}

function printedScore(value: string) {
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0 && value !== '0') return value;
  return new Intl.NumberFormat('en-US', { maximumSignificantDigits: 8 }).format(number);
}

function ScoreEditor({ base, candidate, settings, close, saved }: {
  base: string; candidate: RankedCandidate; settings: PrioritizationSettings; close: () => void; saved: () => void;
}) {
  const previous = candidate.score;
  const current = previous?.settings.version === settings.version ? previous : null;
  const [reach, setReach] = useState(current?.reach.toString() ?? '');
  const [impact, setImpact] = useState(current?.impact.toString() ?? '');
  const [confidence, setConfidence] = useState(current?.confidence.toString() ?? '');
  const [effort, setEffort] = useState(current?.effort.toString() ?? '');
  const action = useAction();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (impact === '') return action.setError('Choose an impact level.');
    if (Number(effort) <= 0) return action.setError('Effort must be greater than zero.');
    const result = await action.run(() => send(base + '/posts/' + candidate.id + '/score', {
      version: previous?.version ?? null, settingsVersion: settings.version,
      reach: Number(reach), impact: Number(impact), confidence: Number(confidence), effort: Number(effort),
    }));
    if (result) saved();
  }

  return <Modal drawer title="Edit RICE score" description={candidate.title} close={close}>
    <form className="form-stack" onSubmit={save}>
      {previous && !current && <p className="muted">This candidate was scored using earlier settings. Enter the estimates using the current units to rank it again.</p>}
      <Label className="form-stack small wrap-anywhere">Reach ({settings.period})
        <Input type="number" required min={0} max={Number.MAX_SAFE_INTEGER} step={1} value={reach} onChange={e => setReach(e.target.value)}/>
      </Label>
      <div className="form-stack small">
        <Label htmlFor="rice-impact">Impact</Label>
        <Select value={impact} onValueChange={setImpact} required>
          <SelectTrigger id="rice-impact" className="w-full"><SelectValue placeholder="Choose an impact level"/></SelectTrigger>
          <SelectContent>{settings.impactScale.map(level => <SelectItem key={level.value} value={String(level.value)}>
            {level.label} ({level.value})
          </SelectItem>)}</SelectContent>
        </Select>
      </div>
      <Label className="form-stack small">Confidence (%)
        <Input type="number" required min={0} max={100} step="any" value={confidence} onChange={e => setConfidence(e.target.value)}/>
      </Label>
      <Label className="form-stack small wrap-anywhere">Effort ({settings.effortUnit})
        <Input type="number" required min={0} step="any" value={effort} onChange={e => setEffort(e.target.value)}/>
      </Label>
      <NoticeBox error={action.error}/>
      <div className="form-actions">
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button disabled={action.pending} aria-busy={action.pending}>Save score</Button>
      </div>
    </form>
  </Modal>;
}

function SettingsEditor({ base, settings, close, saved }: {
  base: string; settings: PrioritizationSettings; close: () => void; saved: () => void;
}) {
  const [period, setPeriod] = useState(settings.period);
  const [effortUnit, setEffortUnit] = useState(settings.effortUnit);
  const [levels, setLevels] = useState(() => settings.impactScale.map((level, index) => ({ ...level, value: String(level.value), key: index })));
  const [nextKey, setNextKey] = useState(levels.length);
  const action = useAction();

  async function save(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() => send(base + '/prioritization/settings', {
      version: settings.version, period, effortUnit, impactScale: levels.map(level => ({ value: Number(level.value), label: level.label })),
    }));
    if (result) saved();
  }

  return <Modal drawer title="Scoring settings" description="Scores entered under earlier settings keep their original units and stay out of the current ranking until reviewed." close={close}>
    <form className="form-stack" onSubmit={save}>
      <Label className="form-stack small">Reach period<Input required maxLength={60} value={period} onChange={e => setPeriod(e.target.value)}/></Label>
      <Label className="form-stack small">Effort unit<Input required maxLength={60} value={effortUnit} onChange={e => setEffortUnit(e.target.value)}/></Label>
      <fieldset className="form-stack small">
        <legend className="mb-2 text-sm font-medium">Impact scale</legend>
        <div className="grid grid-cols-[5rem_minmax(0,1fr)_auto] gap-2 text-sm text-muted-foreground" aria-hidden>
          <span>Value</span><span>Label</span>
        </div>
        {levels.map((level, index) => <div key={level.key} className="grid grid-cols-[5rem_minmax(0,1fr)_auto] gap-2">
          <Input aria-label={'Impact value ' + (index + 1)} type="number" min={0} max={100} step={1} required value={level.value}
            onChange={e => setLevels(levels.map(item => item.key === level.key ? { ...item, value: e.target.value } : item))}/>
          <Input aria-label={'Impact label ' + (index + 1)} required maxLength={40} value={level.label}
            onChange={e => setLevels(levels.map(item => item.key === level.key ? { ...item, label: e.target.value } : item))}/>
          <Button type="button" variant="ghost" size="sm" disabled={levels.length <= 2} aria-label={'Remove impact level ' + (index + 1)}
            onClick={() => setLevels(levels.filter(item => item.key !== level.key))}>Remove</Button>
        </div>)}
        <Button type="button" variant="outline" className="justify-self-start" disabled={levels.length >= 10} onClick={() => {
          setLevels([...levels, { key: nextKey, value: '', label: '' }]); setNextKey(nextKey + 1);
        }}>Add impact level</Button>
      </fieldset>
      <NoticeBox error={action.error}/>
      <div className="form-actions">
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button disabled={action.pending} aria-busy={action.pending}>Save settings</Button>
      </div>
    </form>
  </Modal>;
}

export function Prioritization({ base, href, canWrite }: { base: string; href: string; canWrite: boolean }) {
  const [q, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<RankedCandidate>();
  const [editingSettings, setEditingSettings] = useState(false);
  const [message, setMessage] = useState('');
  const query = new URLSearchParams({ q, page: String(page) });
  const state = useData<CandidateRanking>(base + '/prioritization?' + query, revision);
  const data = state?.data;

  function saved(note: string) {
    setEditing(undefined);
    setEditingSettings(false);
    setRevision(value => value + 1);
    setMessage(note);
  }

  return <><PageHeading title="Prioritization" description="Compare impact and effort, then rank candidates by RICE.">
      {canWrite && data && <Button variant="outline" onClick={() => setEditingSettings(true)}><Settings2 size={16}/> Scoring settings</Button>}
    </PageHeading>
    <div className="feedback-list">
    <NoticeBox error={state?.error} message={message} retry={state?.retry}/>
    {data && <div className="content-panel px-6 py-4 text-sm">
      <p><strong>RICE</strong> = Reach × Impact × Confidence ÷ Effort</p>
      <dl className="mt-2 grid gap-2 sm:grid-cols-3">
        <div><dt className="text-muted-foreground">Reach period</dt><dd className="wrap-anywhere">{data.settings.period}</dd></div>
        <div><dt className="text-muted-foreground">Impact scale</dt><dd className="wrap-anywhere">{data.settings.impactScale.map(level => level.label + ' (' + level.value + ')').join(', ')}</dd></div>
        <div><dt className="text-muted-foreground">Effort unit</dt><dd className="wrap-anywhere">{data.settings.effortUnit}</dd></div>
      </dl>
    </div>}
    <section className="content-panel">
    <div className="filter-bar"><Label className="searchbox"><Search size={16}/><span className="sr-only">Search candidates</span>
      <Input type="search" maxLength={120} placeholder="Search candidates" value={q} onChange={e => { setQuery(e.target.value); setPage(1); }}/></Label></div>
    {!state ? <Loading/> : data?.candidates.length ? <>
      <ol aria-label="Feature candidates">
        {data.candidates.map(candidate => {
          const score = candidate.score;
          return <li key={candidate.id} className="candidate-row grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-3">
                {candidate.rank !== null && <span className="text-sm font-semibold tabular-nums">Rank {candidate.rank}</span>}
                <Link className="break-words font-semibold underline-offset-4 hover:underline" href={href + '/staff/post/' + candidate.id}>{candidate.title}</Link>
              </div>
              <p className="text-sm text-muted-foreground">{candidate.board}</p>
              {score ? <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-muted-foreground">Impact</dt><dd className="wrap-anywhere">{impactName(score)} ({score.impact})</dd></div>
                <div><dt className="text-muted-foreground">Effort</dt><dd className="wrap-anywhere">{score.effort} {score.settings.effortUnit}</dd></div>
                <div className="min-w-0"><dt className="text-muted-foreground">RICE {candidate.rank === null && '· earlier settings'}</dt>
                  <dd className="break-all font-medium">{printedScore(score.rice)}</dd></div>
                <div className="col-span-2 sm:col-span-3"><dt className="sr-only">Calculation</dt>
                  <dd className="text-muted-foreground">{score.reach} × {score.impact} × {score.confidence}% ÷ {score.effort}
                    <span className="ml-2 wrap-anywhere">· Reach {score.settings.period}</span>
                  </dd></div>
              </dl> : <p className="mt-2 text-sm text-muted-foreground">Unscored</p>}
            </div>
            {canWrite && <Button variant="outline" className="justify-self-start sm:self-start" aria-label={(score ? 'Edit score for ' : 'Add score for ') + candidate.title}
              onClick={() => setEditing(candidate)}><Pencil size={16}/>{score ? 'Edit score' : 'Add score'}</Button>}
          </li>;
        })}
      </ol>
      <PageNav page={page} size={data.pageSize} total={data.total} change={setPage}/>
    </> : data && <Empty title={q ? 'No matching candidates' : 'No feature candidates'} description={q ? 'Try a different title.' : 'Ideas from your feedback boards will appear here.'}/>}
    </section>
    </div>
    <Closing>{editing && data && <ScoreEditor base={base} candidate={editing} settings={data.settings} close={() => setEditing(undefined)} saved={() => saved('RICE score saved.')}/>}</Closing>
    <Closing>{editingSettings && data && <SettingsEditor base={base} settings={data.settings} close={() => setEditingSettings(false)} saved={() => saved('Scoring settings saved.')}/>}</Closing>
  </>;
}
