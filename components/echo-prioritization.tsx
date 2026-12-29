'use client';

import Link from 'next/link';
import { ArrowDownWideNarrow, MessageCircle, Pencil, Settings2 } from 'lucide-react';
import { PageHeading, PanelHeading } from './app-shell';
import { Cell, ListCount, ListTable, MainCell, MenuCell, Row, SearchBox } from './echo-table';
import { useState, type FormEvent } from 'react';
import type { CandidateRanking, CandidateScore, PrioritizationSettings, RankedCandidate } from '../lib/echo/candidate-model';
import { Closing, Empty, Loading, Modal, NoticeBox, PageNav, send, useAction, useData } from './echo-ui';
import { Button } from './ui/button';
import { DropdownMenuItem } from './ui/dropdown-menu';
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

  return <Modal drawer title={previous ? 'Edit score' : 'Add score'} description={candidate.title} close={close}>
    <form className="form-stack" onSubmit={save}>
      {previous && !current && <p className="muted">This idea was scored with earlier settings. Enter the numbers again to rank it.</p>}
      <Label className="wrap-anywhere">Reach ({settings.period})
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
      <Label>Confidence (%)
        <Input type="number" required min={0} max={100} step="any" value={confidence} onChange={e => setConfidence(e.target.value)}/>
      </Label>
      <Label className="wrap-anywhere">Effort ({settings.effortUnit})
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
      <Label>Reach period<Input required maxLength={60} value={period} onChange={e => setPeriod(e.target.value)}/></Label>
      <Label>Effort unit<Input required maxLength={60} value={effortUnit} onChange={e => setEffortUnit(e.target.value)}/></Label>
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

  return <><PageHeading title="Prioritization" description="Rank ideas by how much they help and how much work they take.">
      {canWrite && data && <Button variant="outline" onClick={() => setEditingSettings(true)}><Settings2 size={16}/> Scoring settings</Button>}
    </PageHeading>
    <div className="feedback-list">
    <NoticeBox error={state?.error} message={message} retry={state?.retry}/>
    <div className="filter-bar"><SearchBox label="Search ideas" value={q} onChange={value => { setQuery(value); setPage(1); }}/></div>
    {!state ? <section className="content-panel"><Loading/></section> : data?.candidates.length ? <>
      <ListTable label="Ideas by score" columns={[{ label: 'Rank', wide: true }, 'Idea', { label: 'Reach', end: true, wide: true }, { label: 'Impact', wide: true }, { label: 'Confidence', end: true, wide: true },
        { label: 'Effort', end: true, wide: true }, { label: 'Score', end: true }, ...(canWrite ? [{ label: 'Actions', hidden: true }] : [])]}>
        {data.candidates.map(candidate => {
          const score = candidate.score, units = score && `${score.settings.period}, ${score.settings.effortUnit}`;
          return <Row key={candidate.id}>
            <Cell wide><span className="tabular-nums">{candidate.rank ?? '—'}</span></Cell>
            <MainCell title={<Link className="row-title" href={href + '/staff/post/' + candidate.id}>{candidate.title}</Link>}
              note={<>{candidate.rank !== null && <span className="phone-only">Rank {candidate.rank} · </span>}{candidate.board}</>}/>
            <Cell wide end>{score ? score.reach.toLocaleString('en') : undefined}</Cell>
            <Cell wide>{score ? <span className="wrap-anywhere">{impactName(score)} ({score.impact})</span> : undefined}</Cell>
            <Cell wide end>{score ? score.confidence + '%' : undefined}</Cell>
            <Cell wide end>{score ? score.effort : undefined}</Cell>
            <Cell end>{!score ? <span className="muted">Not scored</span> : <span title={units ?? undefined}><strong className="font-medium">{printedScore(score.rice)}</strong>
              {candidate.rank === null && <small className="score-note">Earlier settings</small>}</span>}</Cell>
            {canWrite && <MenuCell name={candidate.title}><DropdownMenuItem onSelect={() => setEditing(candidate)}><Pencil/>{score ? 'Edit score' : 'Add score'}</DropdownMenuItem>
              <DropdownMenuItem asChild><Link href={href + '/staff/post/' + candidate.id}><MessageCircle/> Open idea</Link></DropdownMenuItem></MenuCell>}
          </Row>;
        })}
      </ListTable>
      <div className="list-end"><ListCount total={data.total} one="idea" many="ideas" q={q}/><PageNav page={page} size={data.pageSize} total={data.total} change={setPage}/></div>
    </> : data && <section className="content-panel"><Empty icon={<ArrowDownWideNarrow size={18}/>} title={q ? 'No matching ideas' : 'No ideas yet'} description={q ? 'Try another title.' : 'Ideas from your feedback boards appear here.'}
      action={q ? <Button variant="outline" onClick={() => setQuery('')}>Clear search</Button> : undefined}/></section>}
    {data && <section className="content-panel" aria-label="How the score works"><PanelHeading title="How the score works" description="Reach × impact × confidence ÷ effort. A higher score comes first."/>
      <dl className="score-units">
        <div><dt>Reach is counted</dt><dd>{data.settings.period}</dd></div>
        <div><dt>Impact levels</dt><dd>{data.settings.impactScale.map(level => level.label + ' (' + level.value + ')').join(', ')}</dd></div>
        <div><dt>Effort is counted in</dt><dd>{data.settings.effortUnit}</dd></div>
      </dl></section>}
    </div>
    <Closing>{editing && data && <ScoreEditor base={base} candidate={editing} settings={data.settings} close={() => setEditing(undefined)} saved={() => saved('Score saved.')}/>}</Closing>
    <Closing>{editingSettings && data && <SettingsEditor base={base} settings={data.settings} close={() => setEditingSettings(false)} saved={() => saved('Scoring settings saved.')}/>}</Closing>
  </>;
}
