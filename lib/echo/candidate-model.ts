export type PrioritizationSettings = {
  version: number;
  period: string;
  effortUnit: string;
  impactScale: { value: number; label: string }[];
};

export const defaultPrioritization: PrioritizationSettings = {
  version: 1,
  period: 'per quarter',
  effortUnit: 'person-weeks',
  impactScale: [{ value: 1, label: 'Low' }, { value: 2, label: 'Medium' }, { value: 3, label: 'High' }],
};

export type CandidateScore = {
  version: number;
  reach: number;
  impact: number;
  confidence: number;
  effort: number;
  settings: PrioritizationSettings;
  rice: string;
};

export type RankedCandidate = {
  id: string;
  title: string;
  board: string;
  rank: number | null;
  score: CandidateScore | null;
};

export type CandidateRanking = {
  settings: PrioritizationSettings;
  candidates: RankedCandidate[];
  page: number;
  pageSize: number;
  total: number;
};

export type EvidenceKind = 'submission' | 'support';
export type EvidenceSource = {
  id: string;
  kind: EvidenceKind;
  title: string;
  channel: string;
  author: string;
  createdAt: string;
  sourceReference: string | null;
};
