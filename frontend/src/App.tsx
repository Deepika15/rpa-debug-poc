import { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import axios from 'axios';
import { useDropzone } from 'react-dropzone';

type TriageResult = {
  summary: string;
  stage: {
    name: string;
    confidence: number;
    evidence: string[];
  };
  prioritizedErrors: Array<{
    title: string;
    severity: 'critical' | 'high' | 'medium' | 'low';
    rationale: string;
    likelyCause: string;
    suggestedFixes: string[];
    evidence: string[];
  }>;
  suggestedNextActions: string[];
  assumptions: string[];
};

type UploadState = {
  csv?: File;
  bprelease?: File;
  sdd?: File;
};

type StepId = 'upload' | 'logPreview' | 'artifactsPreview' | 'analyze';

type CsvPreview = {
  headers: string[];
  rows: string[][];
  rawSnippet: string;
};

function prettyBytes(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function FileCard({ label, file, onRemove }: { label: string; file?: File; onRemove: () => void }) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="rounded-2xl border border-white/10 bg-white/5 p-4 shadow-glow"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-xs text-white/60">{label}</div>
          <div className="mt-1 text-sm font-semibold text-white">
            {file ? file.name : 'Not selected'}
          </div>
          {file && <div className="mt-1 text-xs text-white/50">{prettyBytes(file.size)}</div>}
        </div>
        {file && (
          <button
            type="button"
            onClick={onRemove}
            className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/80 hover:bg-white/10"
          >
            Remove
          </button>
        )}
      </div>
    </motion.div>
  );
}

function DropArea({
  label,
  accept,
  onFile,
}: {
  label: string;
  accept: Record<string, string[]>;
  onFile: (f: File) => void;
}) {
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    multiple: false,
    accept,
    onDrop: (files) => {
      if (files?.[0]) onFile(files[0]);
    },
  });

  return (
    <div
      {...getRootProps()}
      className={
        "cursor-pointer rounded-2xl border border-dashed p-5 transition " +
        (isDragActive
          ? 'border-indigo-400/70 bg-indigo-500/10'
          : 'border-white/15 bg-white/5 hover:bg-white/7')
      }
    >
      <input {...getInputProps()} />
      <div className="text-sm font-semibold text-white">{label}</div>
      <div className="mt-1 text-xs text-white/60">
        {isDragActive ? 'Drop to attach' : 'Drag & drop, or click to choose a file'}
      </div>
    </div>
  );
}

function Badge({ severity }: { severity: string }) {
  const cls =
    severity === 'critical'
      ? 'bg-rose-500/15 text-rose-200 border-rose-400/20'
      : severity === 'high'
        ? 'bg-amber-500/15 text-amber-200 border-amber-400/20'
        : severity === 'medium'
          ? 'bg-sky-500/15 text-sky-200 border-sky-400/20'
          : 'bg-emerald-500/15 text-emerald-200 border-emerald-400/20';
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] ${cls}`}>{severity}</span>;
}

function StepPill({ active, label, index }: { active: boolean; label: string; index: number }) {
  return (
    <div
      className={
        'flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ' +
        (active ? 'border-indigo-400/30 bg-indigo-500/15 text-white' : 'border-white/10 bg-white/5 text-white/70')
      }
    >
      <div className={active ? 'text-white/90' : 'text-white/50'}>{index}</div>
      <div className="font-medium">{label}</div>
    </div>
  );
}

async function readTextFile(file: File, maxChars: number) {
  const text = await file.text();
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + `\n\n[TRUNCATED: ${text.length - maxChars} chars]`;
}

function parseCsvPreview(text: string, maxRows: number): CsvPreview {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  const headLine = lines[0] ?? '';
  const delim = headLine.includes('\t') && !headLine.includes(',') ? '\t' : ',';
  const split = (line: string) => line.split(delim).map((c) => c.trim());
  const headers = split(headLine).slice(0, 12);
  const rows: string[][] = [];
  for (let i = 1; i < Math.min(lines.length, maxRows + 1); i += 1) {
    rows.push(split(lines[i]).slice(0, 12));
  }
  const rawSnippet = lines.slice(0, Math.min(lines.length, 60)).join('\n');
  return { headers, rows, rawSnippet };
}

export default function App() {
  const [files, setFiles] = useState<UploadState>({});
  const [step, setStep] = useState<StepId>('upload');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TriageResult | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvPreview | null>(null);
  const [bpPreviewText, setBpPreviewText] = useState<string | null>(null);
  const [sddPreviewText, setSddPreviewText] = useState<string | null>(null);

  const webhookUrl = useMemo(
    () =>
      (import.meta.env.VITE_N8N_WEBHOOK_URL as string | undefined) ??
      'http://localhost:5678/webhook/rpa-log-triage',
    []
  );

  async function buildPreviews(nextFiles: UploadState) {
    setError(null);

    if (nextFiles.csv) {
      const csvText = await readTextFile(nextFiles.csv, 250_000);
      setCsvPreview(parseCsvPreview(csvText, 20));
    } else {
      setCsvPreview(null);
    }

    if (nextFiles.bprelease) {
      const bpText = await readTextFile(nextFiles.bprelease, 50_000);
      setBpPreviewText(bpText);
    } else {
      setBpPreviewText(null);
    }

    if (nextFiles.sdd) {
      const name = nextFiles.sdd.name.toLowerCase();
      if (name.endsWith('.txt') || name.endsWith('.md') || name.endsWith('.csv')) {
        const sddText = await readTextFile(nextFiles.sdd, 120_000);
        setSddPreviewText(sddText);
      } else {
        setSddPreviewText(null);
      }
    } else {
      setSddPreviewText(null);
    }
  }

  async function setFileAndPreview(patch: Partial<UploadState>) {
    const next = { ...files, ...patch };
    setFiles(next);
    await buildPreviews(next);
  }

  function canGoToLogPreview() {
    return !!files.csv;
  }

  function canAnalyze() {
    return !!files.csv;
  }

  async function submit() {
    setError(null);
    setResult(null);

    if (!files.csv) {
      setError('Please attach a CSV log file');
      return;
    }

    const fd = new FormData();
    fd.append('csv', files.csv);
    if (files.bprelease) fd.append('bprelease', files.bprelease);
    if (files.sdd) fd.append('sdd', files.sdd);

    setLoading(true);
    try {
      const res = await axios.post(webhookUrl, fd, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });
      setResult(res.data);
    } catch (e: any) {
      setError(e?.response?.data ? JSON.stringify(e.response.data) : e?.message ?? 'Request failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-mesh">
      <div className="flex min-h-screen">
        <div className="w-[300px] shrink-0 border-r border-white/10 bg-black/40 backdrop-blur">
          <div className="p-6">
            <div className="text-xs font-medium text-white/60">n8n x RPA POC</div>
            <div className="mt-1 text-lg font-semibold text-white">RPA Incident Triage</div>
            <div className="mt-2 text-xs text-white/60">Full offline UI. Internal Azure OpenAI via n8n.</div>
          </div>

          <div className="px-6">
            <div className="text-xs font-semibold text-white/70">Journey</div>
            <div className="mt-3 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setStep('upload')}
                className={
                  'rounded-xl border px-4 py-3 text-left text-sm transition ' +
                  (step === 'upload'
                    ? 'border-indigo-400/30 bg-indigo-500/15 text-white'
                    : 'border-white/10 bg-white/5 text-white/80 hover:bg-white/10')
                }
              >
                <div className="text-xs text-white/60">Step 1</div>
                <div className="font-semibold">Upload</div>
              </button>

              <button
                type="button"
                onClick={() => canGoToLogPreview() && setStep('logPreview')}
                disabled={!canGoToLogPreview()}
                className={
                  'rounded-xl border px-4 py-3 text-left text-sm transition disabled:opacity-50 ' +
                  (step === 'logPreview'
                    ? 'border-indigo-400/30 bg-indigo-500/15 text-white'
                    : 'border-white/10 bg-white/5 text-white/80 hover:bg-white/10')
                }
              >
                <div className="text-xs text-white/60">Step 2</div>
                <div className="font-semibold">Preview log</div>
              </button>

              <button
                type="button"
                onClick={() => canGoToLogPreview() && setStep('artifactsPreview')}
                disabled={!canGoToLogPreview()}
                className={
                  'rounded-xl border px-4 py-3 text-left text-sm transition disabled:opacity-50 ' +
                  (step === 'artifactsPreview'
                    ? 'border-indigo-400/30 bg-indigo-500/15 text-white'
                    : 'border-white/10 bg-white/5 text-white/80 hover:bg-white/10')
                }
              >
                <div className="text-xs text-white/60">Step 3</div>
                <div className="font-semibold">Preview artifacts</div>
              </button>

              <button
                type="button"
                onClick={() => canAnalyze() && setStep('analyze')}
                disabled={!canAnalyze()}
                className={
                  'rounded-xl border px-4 py-3 text-left text-sm transition disabled:opacity-50 ' +
                  (step === 'analyze'
                    ? 'border-indigo-400/30 bg-indigo-500/15 text-white'
                    : 'border-white/10 bg-white/5 text-white/80 hover:bg-white/10')
                }
              >
                <div className="text-xs text-white/60">Step 4</div>
                <div className="font-semibold">AI triage</div>
              </button>
            </div>
          </div>

          <div className="mt-8 px-6">
            <div className="text-xs font-semibold text-white/70">More features (placeholder)</div>
            <div className="mt-3 flex flex-col gap-2">
              <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
                <div className="text-sm font-semibold text-white/85">Error trend dashboard</div>
                <div className="mt-1 text-xs text-white/55">Group recurring errors and hotspots</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
                <div className="text-sm font-semibold text-white/85">Runbook suggestions</div>
                <div className="mt-1 text-xs text-white/55">Auto-generate first response steps</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
                <div className="text-sm font-semibold text-white/85">Ticket export</div>
                <div className="mt-1 text-xs text-white/55">Create Jira/ServiceNow payloads</div>
              </div>
            </div>
          </div>

          <div className="mt-8 px-6 pb-6 text-[11px] text-white/45">
            Webhook:
            <div className="mt-1 break-all text-white/55">{webhookUrl ?? '(not configured)'}</div>
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          <div className="mx-auto w-full max-w-6xl px-6 py-10">
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="rounded-3xl border border-white/10 bg-black/30 p-8 shadow-glow">
              <div className="flex flex-col gap-2">
                <div className="text-xs font-medium text-white/60">Demo flow</div>
                <div className="text-3xl font-semibold text-white">Upload → Preview → AI Triage</div>
                <div className="max-w-3xl text-sm text-white/70">
                  Step-by-step journey: first showcase the log, then show artifacts, then bring AI in.
                </div>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-2">
                <StepPill active={step === 'upload'} index={1} label="Upload" />
                <StepPill active={step === 'logPreview'} index={2} label="Preview log" />
                <StepPill active={step === 'artifactsPreview'} index={3} label="Preview artifacts" />
                <StepPill active={step === 'analyze'} index={4} label="AI triage" />
              </div>

              <div className="mt-8">
                <AnimatePresence mode="wait">
                  {step === 'upload' && (
                    <motion.div
                      key="upload"
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -12 }}
                      className="grid grid-cols-1 gap-4 md:grid-cols-3"
                    >
                      <DropArea
                        label="1) CSV log file (required)"
                        accept={{ 'text/csv': ['.csv'], 'text/plain': ['.txt'] }}
                        onFile={(csv) => void setFileAndPreview({ csv })}
                      />
                      <DropArea
                        label="2) Blue Prism .bprelease (optional)"
                        accept={{ 'application/octet-stream': ['.bprelease'], 'application/zip': ['.zip'] }}
                        onFile={(bprelease) => void setFileAndPreview({ bprelease })}
                      />
                      <DropArea
                        label="3) SDD document (optional)"
                        accept={{
                          'application/pdf': ['.pdf'],
                          'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
                          'application/msword': ['.doc'],
                          'text/plain': ['.txt'],
                          'text/markdown': ['.md'],
                          'text/csv': ['.csv'],
                        }}
                        onFile={(sdd) => void setFileAndPreview({ sdd })}
                      />
                    </motion.div>
                  )}

                  {step === 'logPreview' && (
                    <motion.div
                      key="logPreview"
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -12 }}
                      className="rounded-2xl border border-white/10 bg-white/5 p-5"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="text-sm font-semibold text-white">Step 2: Log file preview</div>
                          <div className="mt-1 text-xs text-white/60">We show your runtime log first before any AI is used.</div>
                        </div>
                        <div className="text-xs text-white/50">{files.csv?.name}</div>
                      </div>

                      {!csvPreview ? (
                        <div className="mt-4 text-sm text-white/70">No CSV preview available.</div>
                      ) : (
                        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                          <div className="overflow-hidden rounded-xl border border-white/10 bg-black/20">
                            <div className="border-b border-white/10 px-4 py-2 text-xs font-semibold text-white/80">Structured preview (first 20 rows)</div>
                            <div className="max-h-[340px] overflow-auto">
                              <table className="w-full border-collapse text-left text-xs">
                                <thead className="sticky top-0 bg-black/60 backdrop-blur">
                                  <tr>
                                    {csvPreview.headers.map((h, i) => (
                                      <th key={i} className="border-b border-white/10 px-3 py-2 font-semibold text-white/80">
                                        {h || `col_${i + 1}`}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {csvPreview.rows.map((r, ri) => (
                                    <tr key={ri} className={ri % 2 === 0 ? 'bg-white/0' : 'bg-white/5'}>
                                      {csvPreview.headers.map((_, ci) => (
                                        <td key={ci} className="border-b border-white/5 px-3 py-2 text-white/70">
                                          {r[ci] ?? ''}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>

                          <div className="overflow-hidden rounded-xl border border-white/10 bg-black/20">
                            <div className="border-b border-white/10 px-4 py-2 text-xs font-semibold text-white/80">Raw snippet</div>
                            <pre className="m-0 max-h-[340px] overflow-auto whitespace-pre-wrap px-4 py-3 text-[11px] leading-relaxed text-white/70">
                              {csvPreview.rawSnippet}
                            </pre>
                          </div>
                        </div>
                      )}
                    </motion.div>
                  )}

                  {step === 'artifactsPreview' && (
                    <motion.div
                      key="artifactsPreview"
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -12 }}
                      className="rounded-2xl border border-white/10 bg-white/5 p-5"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="text-sm font-semibold text-white">Step 3: Artifacts preview</div>
                          <div className="mt-1 text-xs text-white/60">Show what was attached (release + SDD) before AI triage.</div>
                        </div>
                      </div>

                      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                        <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                          <div className="flex items-center justify-between gap-3">
                            <div className="text-sm font-semibold text-white">Blue Prism release</div>
                            <div className="text-xs text-white/50">{files.bprelease ? prettyBytes(files.bprelease.size) : 'Not attached'}</div>
                          </div>
                          <div className="mt-1 text-xs text-white/60">{files.bprelease?.name ?? 'Attach a .bprelease to enrich context'}</div>
                          {bpPreviewText && (
                            <pre className="mt-3 max-h-[260px] overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[11px] leading-relaxed text-white/70">
                              {bpPreviewText}
                            </pre>
                          )}
                          {!bpPreviewText && files.bprelease && (
                            <div className="mt-3 text-xs text-white/55">
                              Preview is limited for binary release files. The workflow will still use it as context alongside the log.
                            </div>
                          )}
                        </div>

                        <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                          <div className="flex items-center justify-between gap-3">
                            <div className="text-sm font-semibold text-white">SDD document</div>
                            <div className="text-xs text-white/50">{files.sdd ? prettyBytes(files.sdd.size) : 'Not attached'}</div>
                          </div>
                          <div className="mt-1 text-xs text-white/60">{files.sdd?.name ?? 'Attach SDD (.txt/.md recommended) for better stage mapping'}</div>
                          {sddPreviewText && (
                            <pre className="mt-3 max-h-[260px] overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[11px] leading-relaxed text-white/70">
                              {sddPreviewText}
                            </pre>
                          )}
                          {!sddPreviewText && files.sdd && (
                            <div className="mt-3 text-xs text-white/55">For this POC, SDD preview works best with .txt/.md files.</div>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {step === 'analyze' && (
                    <motion.div
                      key="analyze"
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -12 }}
                      className="rounded-2xl border border-white/10 bg-white/5 p-5"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className="text-sm font-semibold text-white">Step 4: AI triage (n8n workflow)</div>
                          <div className="mt-1 text-xs text-white/60">Now we send the files to n8n to analyze and prioritize errors.</div>
                        </div>
                        <div className="text-xs text-white/50">Webhook: {webhookUrl ?? '(not configured)'}</div>
                      </div>

                      <div className="mt-4 flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void submit()}
                          disabled={loading || !canAnalyze()}
                          className="rounded-2xl bg-indigo-500 px-5 py-3 text-sm font-semibold text-white shadow-glow transition hover:bg-indigo-400 disabled:opacity-60"
                        >
                          {loading ? 'Analyzing…' : 'Run AI triage'}
                        </button>
                        <div className="text-xs text-white/60">CSV required. Optional artifacts will improve results.</div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                <AnimatePresence>
                  <FileCard label="CSV" file={files.csv} onRemove={() => void setFileAndPreview({ csv: undefined })} />
                  <FileCard label="Blue Prism Release" file={files.bprelease} onRemove={() => void setFileAndPreview({ bprelease: undefined })} />
                  <FileCard label="SDD" file={files.sdd} onRemove={() => void setFileAndPreview({ sdd: undefined })} />
                </AnimatePresence>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setResult(null);
                      setStep((s) => (s === 'upload' ? 'upload' : s === 'logPreview' ? 'upload' : s === 'artifactsPreview' ? 'logPreview' : 'artifactsPreview'));
                    }}
                    className="rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
                  >
                    Back
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setResult(null);
                      if (step === 'upload') {
                        if (!canGoToLogPreview()) {
                          setError('Please attach a CSV log file first');
                          return;
                        }
                        setStep('logPreview');
                        return;
                      }
                      if (step === 'logPreview') {
                        setStep('artifactsPreview');
                        return;
                      }
                      if (step === 'artifactsPreview') {
                        setStep('analyze');
                        return;
                      }
                    }}
                    disabled={step === 'analyze'}
                    className="rounded-2xl bg-indigo-500 px-4 py-2 text-sm font-semibold text-white shadow-glow transition hover:bg-indigo-400 disabled:opacity-60"
                  >
                    Next
                  </button>
                </div>
                <div className="text-xs text-white/50">Tip: the flow is Upload → Preview log → Preview artifacts → AI triage</div>
              </div>

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    className="mt-6 rounded-2xl border border-rose-400/20 bg-rose-500/10 p-4 text-sm text-rose-100"
                  >
                    {error}
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>

            <AnimatePresence>
              {result && (
                <motion.div
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 14 }}
                  className="mt-8 rounded-3xl border border-white/10 bg-black/30 p-8 shadow-glow"
                >
                  <div className="flex flex-col gap-2">
                    <div className="text-xs font-medium text-white/60">Result</div>
                    <div className="text-2xl font-semibold text-white">
                      {result.stage?.name || 'Stage'}{' '}
                      <span className="text-sm font-normal text-white/60">(confidence {Math.round((result.stage?.confidence ?? 0) * 100)}%)</span>
                    </div>
                    <div className="text-sm text-white/70">{result.summary}</div>
                  </div>

                  <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                      <div className="text-sm font-semibold text-white">Prioritized errors</div>
                      <div className="mt-3 flex flex-col gap-3">
                        {result.prioritizedErrors?.map((e, idx) => (
                          <motion.div
                            key={idx}
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: Math.min(idx * 0.03, 0.2) }}
                            className="rounded-xl border border-white/10 bg-black/20 p-4"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="text-sm font-semibold text-white">{e.title}</div>
                              <Badge severity={e.severity} />
                            </div>
                            <div className="mt-2 text-xs text-white/70">{e.rationale}</div>
                            <div className="mt-3">
                              <div className="text-xs font-semibold text-white/80">Likely cause</div>
                              <div className="mt-1 text-xs text-white/65">{e.likelyCause}</div>
                            </div>
                            <div className="mt-3">
                              <div className="text-xs font-semibold text-white/80">Suggested fixes</div>
                              <ul className="mt-1 list-disc pl-5 text-xs text-white/65">
                                {e.suggestedFixes?.map((f, i) => (
                                  <li key={i}>{f}</li>
                                ))}
                              </ul>
                            </div>
                          </motion.div>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col gap-4">
                      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                        <div className="text-sm font-semibold text-white">Next actions</div>
                        <ul className="mt-3 list-disc pl-5 text-sm text-white/70">
                          {result.suggestedNextActions?.map((a, i) => (
                            <li key={i}>{a}</li>
                          ))}
                        </ul>
                      </div>

                      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                        <div className="text-sm font-semibold text-white">Assumptions</div>
                        <ul className="mt-3 list-disc pl-5 text-sm text-white/70">
                          {result.assumptions?.map((a, i) => (
                            <li key={i}>{a}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="mt-8 text-center text-xs text-white/35">POC UI — drag, drop, triage, repeat.</div>
          </div>
        </div>
      </div>
    </div>
  );
}
