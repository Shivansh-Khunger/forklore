'use client';
// From "I want to be able to..." to a course: interview, goal card, level check, skill map, plan. A paper joins at the level check.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useSelector } from '@tanstack/react-store';
import { ArrowLeft, ArrowRight, Check, ClipboardList, Clock, Eye, Flag, Gauge, Laptop, ListChecks, Map as MapIcon, MessagesSquare, MinusCircle, PencilLine, Quote, Scale, ScrollText, Search, TriangleAlert, Wrench, X, type LucideIcon } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Twig } from '@/components/art/twig';
import { toast } from 'sonner';
import { Failed, field, LangSelect, Mic1, Options, SignedOut, Sure, Waiting } from '@/components/app/bits';
import { SkillMap } from '@/components/app/skill-map';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { prepareLesson } from '@/lib/data';
import { milestones, nextIdea, skillMap } from '@/lib/logic';
import { queryClient } from '@/lib/query';
import type { GoalCard, OverviewPart } from '@/lib/schemas';
import { useUser } from '@/lib/session';
import { draft, dropDraft, patchDraft, ready, type Draft, type Step } from '@/lib/stores';
import { rows, supabase } from '@/lib/supabase';
import { useL } from '@/lib/translate';
import { cn } from '@/lib/utils';

const NAMES: Record<Step, { name: string; icon: LucideIcon }> = { questions: { name: 'Interview', icon: MessagesSquare }, overview: { name: 'Overview', icon: ScrollText }, card: { name: 'Goal', icon: Flag }, level: { name: 'Level', icon: Gauge }, skills: { name: 'Your map', icon: MapIcon }, plan: { name: 'Plan', icon: ListChecks } };
const go = (step: Step, more: Partial<Draft> = {}) => { patchDraft({ step, ...more }); scrollTo(0, 0); };
const H = ({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) => <header className="mb-8"><h1 className="font-medium tracking-tight text-[clamp(28px,4.6vw,40px)] leading-[1.15]">{children}</h1>{sub && <p className="mt-3 text-lg leading-7 text-muted-foreground">{sub}</p>}</header>;

/** Fetches one part of the draft once and keeps it there, so going back or reloading costs nothing. */
function usePart<K extends 'study' | 'card' | 'level' | 'plan' | 'changes'>(d: Draft, key: K, job: () => Promise<NonNullable<Draft[K]>>, when = true) {
  const q = useQuery({ queryKey: ['draft', d.id, key], enabled: when && d[key] === undefined, staleTime: 0, retry: false, queryFn: async () => { const v = await job(); if (draft.get()?.id === d.id) patchDraft({ [key]: v }); return v; } });
  return { value: d[key] as NonNullable<Draft[K]> | undefined, error: d[key] === undefined && !q.isFetching ? q.error : null, retry: () => { void q.refetch(); } };
}

export function Setup() {
  const d = useSelector(draft), loaded = useSelector(ready), user = useUser(), router = useRouter();
  if (!loaded || user === undefined) return null;
  const steps: Step[] = d?.upload ? ['overview', 'level', 'skills', 'plan'] : ['questions', 'card', 'level', 'skills', 'plan'], at = d ? steps.indexOf(d.step) : -1;
  const Part = d && { questions: Interview, overview: Overview, card: Goal, level: Level, skills: Skills, plan: Plan }[d.step];
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-4 px-4">
          <Button variant="ghost" size="icon" aria-label="Close. Your answers are kept." onClick={() => router.push('/home')}><X className="size-5" /></Button>
          <ol aria-label="Steps" className="flex flex-1 items-center gap-2">
            {steps.map((s, i) => { const { name, icon: Icon } = NAMES[s]; return (
              <li key={s} aria-current={i === at ? 'step' : undefined} className="flex flex-1 flex-col gap-1.5"><span className={cn('h-1.5', i < at ? 'bg-mint' : i === at ? 'bg-lav' : 'bg-input/60')} /><span className={cn('flex items-center gap-1.5 text-xs max-sm:sr-only', i === at ? 'text-foreground' : 'text-muted-foreground')}>{i < at ? <Check className="size-3.5 text-mint" /> : <Icon className="size-3.5" />}{name}</span></li>
            ); })}
          </ol>
          <LangSelect compact />
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-2xl flex-1 px-5 py-10 sm:py-14">
        {!d || !Part ? <div className="grid justify-items-center gap-5 py-20 text-center"><h1 className="font-medium tracking-tight text-2xl">Nothing is being set up</h1><Button asChild><Link href="/home">Start with a goal</Link></Button></div>
          : !user ? <SignedOut what="Continue to build your course" />
          : <motion.div key={d.step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.2 }}><Part d={d} /></motion.div>}
      </main>
    </div>
  );
}

/** Twig asks one question at a time. Each depends on the answers before it, so changing an answer drops the questions after it. */
function Interview({ d }: { d: Draft }) {
  const talk = d.talk ?? [], asked = talk.filter(t => t.answer != null), now = talk.find(t => t.answer == null), said = useL(talk), cur = now && said[asked.length], [text, setText] = useState(''), box = useRef<HTMLHeadingElement>(null);
  const finish = () => go('card', { card: undefined, study: undefined, talk: asked });
  const after = (list: typeof asked) => ({ queryKey: ['draft', d.id, 'talk', list.map(t => t.answer)], retry: false, staleTime: Infinity, queryFn: () => api('interview', { goal: d.goal, asked: list.map(t => ({ q: t.q, answer: t.answer! })) }) });
  const next = useQuery({ ...after(asked), enabled: !now });
  useEffect(() => { if (now || next.data === undefined) return; if (next.data) patchDraft({ talk: [...asked, next.data] }); else finish(); }, [next.data, !now]);   // eslint-disable-line
  // Most people take the suggestion, so what follows it is fetched while they read.
  useEffect(() => { const best = now?.options[now.suggested]; if (best) void queryClient.prefetchQuery(after([...asked, { ...now!, answer: best.text }])); }, [now?.q]);   // eslint-disable-line
  const say = (answer: string) => { if (!now || !answer.trim()) return; setText(''); patchDraft({ talk: [...asked, { ...now, answer: answer.trim() }] }); };
  const redo = (i: number) => patchDraft({ talk: [...asked.slice(0, i), { ...asked[i], answer: undefined }] });
  useEffect(() => { if (asked.length && now) box.current?.focus(); }, [asked.length, !now]);   // eslint-disable-line
  return (
    <>
      <p className="mb-6 rounded-[20px] bg-muted px-5 py-4 text-lg leading-7"><span className="block text-sm text-muted-foreground">You want to be able to</span>{d.goal}</p>
      {!!asked.length && <details key={String(asked.length > 2)} open={asked.length < 3} className="mb-8"><summary className="py-1 text-muted-foreground">{asked.length === 1 ? 'Your answer so far' : `Your ${asked.length} answers so far`}</summary><ol className="mt-2 grid gap-1">{asked.map((t, i) => (
        <li key={i} className="flex items-start gap-3 py-1.5"><Check className="mt-1 size-4 shrink-0 text-mint" /><p className="min-w-0 flex-1 leading-6"><span className="block text-sm text-muted-foreground">{said[i]?.q ?? t.q}</span>{t.answer}</p><Button variant="ghost" size="icon-sm" aria-label={`Change your answer to: ${t.q}`} onClick={() => redo(i)}><PencilLine /></Button></li>
      ))}</ol></details>}
      {next.error && !next.isFetching && !now ? <Failed message={next.error.message} retry={() => { void next.refetch(); }} />
        : !cur ? <div role="status" className="flex items-center gap-4 py-4 text-lg"><Twig className="h-12 w-auto animate-hop" />{asked.length ? 'Thinking about what to ask next' : 'Thinking about your goal'}</div>
        : (
          <motion.form key={asked.length} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} onSubmit={e => { e.preventDefault(); say(text); }}>
            <div className="mb-6 flex items-start gap-4"><Twig className="mt-1 h-10 w-auto flex-none" /><h1 ref={box} tabIndex={-1} id="qh" className="text-2xl leading-9 font-medium outline-none">{cur.q}</h1></div>
            <div className="grid gap-2.5">{cur.options.map((o, i) => { const best = i === cur.suggested; return (
              <button key={i} type="button" onClick={() => say(now.options[i].text)} className={cn('rounded-[20px] px-5 py-4 text-left transition-colors', best ? 'bg-accent hover:bg-input' : 'bg-muted hover:bg-accent')}>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-lg leading-6 font-medium">{o.text}{best && <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs text-primary-foreground">Twig suggests</span>}</span>
                {o.note && <span className="mt-1 block leading-6 text-muted-foreground">{o.note}</span>}
                {best && cur.because && <span className="mt-1.5 block leading-6">{cur.because}</span>}
              </button>
            ); })}</div>
            <div className="relative mt-3"><input aria-labelledby="qh" value={text} onChange={e => setText(e.target.value)} maxLength={600} placeholder="Or say it your way" autoComplete="off" className={cn(field, 'h-13 rounded-[20px] px-5 pr-24')} /><span className="absolute top-1 right-1.5 flex"><Mic1 onText={setText} /><Button type="submit" variant="ghost" size="icon" aria-label="Answer" disabled={!text.trim()}><ArrowRight className="size-5" /></Button></span></div>
          </motion.form>
        )}
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" disabled={!asked.length} onClick={() => redo(asked.length - 1)}><ArrowLeft />Back</Button>
        {asked.length > 1 && <Button variant="ghost" onClick={finish}>That is enough<ArrowRight /></Button>}
      </div>
    </>
  );
}

function Goal({ d }: { d: Draft }) {
  const answers = (d.talk ?? []).flatMap(t => (t.answer ? [{ question: t.q, answer: t.answer }] : []));
  const study = usePart(d, 'study', () => api('study', { goal: d.goal, answers }), !d.card);
  const { value, error, retry } = usePart(d, 'card', () => api('card', { goal: d.goal, answers, findings: d.study }), !!d.study), c = useL(value);
  if (study.error || error) return <Failed message={(study.error ?? error)!.message} retry={study.error ? study.retry : retry} />;
  if (!value && !d.study) return <Waiting title="Searching the web first"><p>Three researchers are looking up how this really works, what goes wrong in production, and what good teams choose today. Your plan is built on what they find.</p><p className="mt-3">This takes a minute or two.</p></Waiting>;
  if (!c || !value) return <Waiting title="Writing your goal"><p>Choosing what it needs, and what you can skip.</p></Waiting>;
  const save = (f: FormData) => { const next: GoalCard = { ...value }; for (const k of ['can', 'project', 'hours', 'deadline'] as const) { const v = String(f.get(k) ?? '').trim(); if (v && v !== c[k]) next[k] = v; } const where = String(f.get('workspace') ?? '').trim(); if (where && where !== c.workspace?.name) next.workspace = { name: where, why: 'You chose it.' }; go('level', { card: next, level: undefined, marks: [] }); };
  return (
    <form action={save}>
      <H sub="Change anything that is not quite right.">Your goal</H>
      <div className="grid gap-5 rounded-[20px] bg-muted p-5 sm:p-7">
        <label className="grid gap-2 text-sm text-foreground/75"><span className="flex items-center gap-2"><Flag className="size-4 text-gold" />When you finish</span><textarea name="can" defaultValue={c.can} key={c.can} required maxLength={1000} className={cn(field, 'field-sizing-content resize-none py-3 text-lg leading-7 text-foreground')} /></label>
        <label className="grid gap-2 text-sm text-foreground/75"><span className="flex items-center gap-2"><Wrench className="size-4 text-gold" />What you will build, from the first lesson on</span><textarea name="project" defaultValue={c.project} key={c.project} required maxLength={1000} className={cn(field, 'field-sizing-content resize-none py-3 leading-7 text-foreground')} /></label>
        {c.workspace && <label className="grid gap-2 text-sm text-foreground/75"><span className="flex items-center gap-2"><Laptop className="size-4 text-gold" />Where you will build it</span><input name="workspace" defaultValue={c.workspace.name} key={c.workspace.name} maxLength={200} className={cn(field, 'h-11 text-foreground')} /><span className="leading-5">{c.workspace.why}</span></label>}
        <div className="grid gap-5 sm:grid-cols-2">{(['hours', 'deadline'] as const).map(k => <label key={k} className="grid gap-2 text-sm text-foreground/75">{k === 'hours' ? 'Time' : 'Deadline'}<input name={k} defaultValue={c[k]} key={c[k]} maxLength={100} className={cn(field, 'h-11 text-foreground')} /></label>)}</div>
      </div>
      <div className="mt-8 grid gap-8 sm:grid-cols-2">
        <section><h2 className="mb-3 flex items-center gap-2 font-medium"><ClipboardList className="size-5 text-mint" />You will learn</h2><ul className="grid gap-2.5">{c.included.map(x => <li key={x} className="flex gap-2.5 leading-6"><Check className="mt-1 size-4 shrink-0 text-mint" />{x}</li>)}</ul></section>
        <section><h2 className="mb-3 flex items-center gap-2 font-medium"><MinusCircle className="size-5 text-muted-foreground" />You can skip</h2><ul className="grid gap-2.5">{c.skipped.map(x => <li key={x.topic} className="leading-6"><span className="text-foreground/90">{x.topic}</span><span className="block text-sm text-muted-foreground">{x.why}</span></li>)}</ul></section>
      </div>
      <div className="mt-10 flex items-center justify-between"><Button variant="ghost" onClick={() => go('questions', { talk: d.talk?.map((t, i, all) => (i === all.length - 1 ? { ...t, answer: undefined } : t)) })}><ArrowLeft />Back</Button><Button type="submit">That is my goal<ArrowRight /></Button></div>
    </form>
  );
}

const PURPOSES: { icon: LucideIcon; name: string; line: string; can: string }[] = [
  { icon: Eye, name: 'Get the gist', line: 'The idea and why it matters', can: 'explain the main idea of' },
  { icon: Search, name: 'Understand the method', line: 'How it works, step by step', can: 'explain, step by step, the method in' },
  { icon: Scale, name: 'Judge whether to trust it', line: 'The evidence, the limits, what is missing', can: 'judge how far to trust' },
  { icon: Wrench, name: 'Use it in my own work', line: 'What to copy, change and avoid', can: 'use, in your own work, the ideas in' },
];
function Overview({ d }: { d: Draft }) {
  const up = d.upload!, o = useL(up.overview);
  const parts: [string, OverviewPart][] = [['The question', o.question], ['What they did', o.did], ['What they found', o.found], ['The limits', o.limits]];
  const pick = (p: (typeof PURPOSES)[number]) => go('level', { level: undefined, marks: [], card: { title: up.overview.title, can: `You will ${p.can} “${up.overview.title}”.`, purpose: p.name, project: 'State the claim, the evidence for it and one reason to be careful, in your own words.', included: [], skipped: [] } });
  return (
    <>
      <p className="mb-3 font-mono text-sm text-muted-foreground">{up.name}, {up.pages} {up.pages === 1 ? 'page' : 'pages'}</p>
      <H>{o.title}</H>
      {!!up.unread.length && <p className="rounded-lg mb-6 flex gap-3 border border-gold/40 bg-gold/10 p-4"><TriangleAlert className="size-5 shrink-0 text-gold" />These pages could not be read, so nothing from them is taught: {up.unread.join(', ')}.</p>}
      <dl className="grid divide-y border-y">
        {parts.map(([name, p]) => (
          <div key={name} className="grid gap-x-6 gap-y-1 py-5 sm:grid-cols-[130px_1fr]"><dt className="text-muted-foreground">{name}</dt><dd className="leading-7">{p.text}
            {p.page ? <details className="mt-2 text-sm text-muted-foreground"><summary className="inline-flex items-center gap-1.5 text-lav"><Quote className="size-3.5" />Page {p.page}</summary><p className="mt-2 border-l-2 pl-3 leading-6">“{p.quote}”</p></details> : <p className="mt-2 text-sm text-gold">No supporting passage was found, so treat this with care.</p>}</dd></div>
        ))}
      </dl>
      <h2 className="mt-10 mb-4 text-xl font-medium">What do you want from it?</h2>
      <div className="grid gap-3 sm:grid-cols-2">{PURPOSES.map(p => <button key={p.name} type="button" onClick={() => pick(p)} className="rounded-[20px] flex gap-4 border bg-card p-5 text-left transition-colors hover:border-lav hover:bg-accent/50"><p.icon className="mt-0.5 size-5 shrink-0 text-lav" /><span><span className="block font-medium">{p.name}</span><span className="text-sm text-muted-foreground">{p.line}</span></span></button>)}</div>
    </>
  );
}

function Level({ d }: { d: Draft }) {
  const { value, error, retry } = usePart(d, 'level', () => api('level', { goal: d.card!, findings: d.study, upload_id: d.upload?.id })), qs = useL(value), [pick, setPick] = useState<number | null>(null);
  if (error) return <Failed message={error.message} retry={retry} />;
  if (!qs || !value) return <Waiting title="Finding your starting point"><p>Working back from your goal to the ideas it rests on.</p></Waiting>;
  const i = nextIdea(value.length, d.marks);
  if (i < 0) return <Failed message="The level check has ended."><Button onClick={() => go('skills', { skills: skillMap(value.map(q => q.idea), d.marks) })}>Continue</Button></Failed>;
  const mark = (ok: boolean, sure: boolean) => {
    const marks = [...d.marks, { i, ok, sure }]; setPick(null);
    if (nextIdea(value.length, marks) < 0) go('skills', { marks, skills: skillMap(value.map(q => q.idea), marks), plan: undefined, changes: undefined }); else patchDraft({ marks });
  };
  return (
    <motion.div key={i} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.18 }}>
      <p className="mb-3 text-muted-foreground"><span className="font-mono text-sm text-lav">Question {d.marks.length + 1}</span>. No score. This only finds where to start.</p>
      <h1 className="mb-7 text-2xl leading-9 font-medium">{qs[i].q}</h1>
      <Options options={qs[i].options} value={pick} onPick={setPick} />
      <Sure className="mt-6" ready={pick != null} onPick={sure => mark(pick === value[i].right, sure)}><Button variant="ghost" className="max-sm:w-full sm:ml-auto" onClick={() => mark(false, false)}>I don’t know</Button></Sure>
    </motion.div>
  );
}

function Skills({ d }: { d: Draft }) {
  const skills = d.skills ?? {}, solid = Object.values(skills).filter(s => s === 'solid').length;
  return (
    <>
      <H sub={solid ? `You already have ${solid} of ${Object.keys(skills).length}. Lessons skip those.` : 'Lessons will build these from the ground up.'}>What you know so far</H>
      <SkillMap skills={skills} onChange={(k, v) => patchDraft({ skills: { ...skills, [k]: v } })} />
      <div className="mt-8 flex items-center justify-between gap-4"><p className="text-sm text-muted-foreground">Looks wrong? Tap a level to fix it.</p><Button onClick={() => go('plan', { plan: undefined, changes: undefined })}>Plan my lessons<ArrowRight /></Button></div>
    </>
  );
}

/** The plan is drafted, then checked by a second reader, then shown. Nothing is written until the learner says yes. A paper's short plan needs neither. */
function Plan({ d }: { d: Draft }) {
  const router = useRouter(), about = { goal: d.card!, skills: d.skills!, findings: d.study }, paper = !!d.upload, [wish, setWish] = useState('');
  const first = usePart(d, 'plan', () => api('syllabus', { ...about, upload_id: d.upload?.id }));
  const second = useQuery({
    queryKey: ['draft', d.id, 'checked'], enabled: !paper && !!d.plan && !d.changes, retry: false, staleTime: 0, gcTime: 0,
    queryFn: async () => { const r = await api('improve', { ...about, plan: d.plan! }); if (draft.get()?.id === d.id) patchDraft(r); return r; },
  });
  const change = useMutation({ mutationFn: () => api('improve', { ...about, plan: d.plan!, wish: wish.trim() }), onSuccess: r => { if (draft.get()?.id === d.id) patchDraft(r); setWish(''); scrollTo({ top: 0, behavior: 'smooth' }); } });
  const start = useMutation({
    mutationFn: async () => {
      const [{ id }] = await rows<{ id: string }[]>(supabase.from('courses').insert({ title: d.card!.title.slice(0, 200), goal: d.card, skills: d.skills, syllabus: d.plan, upload_id: d.upload?.id ?? null }).select('id'));
      await queryClient.invalidateQueries({ queryKey: ['courses'] });
      prepareLesson(id, d.plan![0].id);   // written while the learner looks at the course
      const mine = draft.get()?.id === d.id, open = () => router.push(`/course/${id}`);
      if (mine && location.pathname === '/new') open(); else toast.success('Your course is ready.', { action: { label: 'Open', onClick: open }, duration: 15000 });   // whoever left while it was written is not pulled back
      if (mine) dropDraft();
    },
  });
  const begun = useRef(false), { mutate } = start;
  useEffect(() => { if (paper && d.plan && !begun.current) { begun.current = true; mutate(); } }, [paper, d.plan, mutate]);
  const plan = useL(d.plan), changes = useL(d.changes), error = first.error ?? (second.isFetching ? null : second.error);
  if (error) return <Failed message={error.message} retry={first.error ? first.retry : () => { void second.refetch(); }} />;
  if (start.isPending || (start.isSuccess && !start.isError)) return <Waiting title="Opening your course" />;
  if (paper) return start.error ? <Failed message={start.error.message} retry={() => mutate()} /> : <Waiting title="Planning your lessons"><p>Putting the gaps in order.</p></Waiting>;
  if (!plan || !changes) return (
    <Waiting title={d.plan ? 'Checking the plan' : 'Planning your lessons'}>
      <p>{d.plan ? `The plan has ${d.plan.length} lessons so far. A second reader is walking through it, looking for gaps and for lessons you do not need.` : `Working back from your project to what you know${d.study ? `, using ${d.study.length} findings from the web` : ''}.`}</p>
      <p className="mt-3">This usually takes three to six minutes, because every lesson is built on it. You can look around the app meanwhile, but keep this tab open.</p>
    </Waiting>
  );
  const pages = [...new Map((d.study ?? []).map(f => [f.url, f])).values()];
  const minutes = plan.reduce((n, x) => n + (x.minutes || 20), 0);
  return (
    <>
      <H sub={`${plan.length} lessons, about ${Math.max(1, Math.round(minutes / 60))} ${minutes < 90 ? 'hour' : 'hours'} in all. Nothing is written until you say yes.`}>Your plan</H>
      {!!changes.length && <details open={change.isSuccess} className="mb-8 rounded-[20px] bg-[#e1f5ee] px-5 py-4"><summary className="font-medium text-mint">{change.isSuccess ? 'What changed' : `The second check fixed ${changes.length} ${changes.length === 1 ? 'thing' : 'things'}`}</summary><ul className="mt-3 grid gap-2">{changes.map((c, i) => <li key={i} className="flex gap-2.5 leading-6"><Check className="mt-1 size-4 shrink-0 text-mint" />{c}</li>)}</ul></details>}
      {!!pages.length && <details className="mb-8 rounded-[20px] bg-muted px-5 py-4"><summary className="font-medium">Built on {pages.length} pages from the web</summary><ul className="mt-3 grid gap-2">{pages.map(p => <li key={p.url} className="leading-6"><a href={p.url} target="_blank" rel="noreferrer" className="text-lav underline underline-offset-4 break-words">{p.title || p.url}</a></li>)}</ul></details>}
      <ol className="grid gap-9">{milestones(plan).map((m, k) => (
        <li key={k}>
          {m.title && <div className="mb-3"><h2 className="flex items-start gap-2.5 text-xl leading-7 font-medium"><Flag className="mt-1 size-5 shrink-0 text-gold" />{m.title}</h2>{m.usable && <p className="mt-1 pl-7.5 leading-6 text-muted-foreground">{m.usable}</p>}</div>}
          <ol className="grid gap-2.5">{m.lessons.map(x => (
            <li key={x.id} className="flex gap-4 rounded-[20px] bg-muted p-5">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-background font-medium">{x.n}</span>
              <div className="min-w-0 flex-1"><h3 className="pt-1 text-lg leading-7 font-medium">{x.title}</h3>{x.why && <p className="mt-1 leading-6">{x.why}</p>}{!!x.depth?.length && <details className="mt-2"><summary className="text-lav">What it goes into</summary><ul className="mt-2 grid list-disc gap-1.5 pl-5 leading-6">{x.depth.map(t => <li key={t}>{t}</li>)}</ul></details>}<p className="mt-2 flex gap-2 leading-6 text-muted-foreground"><Wrench className="mt-1 size-4 shrink-0" />{x.makes}</p><p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground"><Clock className="size-4" />{x.minutes || 20} min</p></div>
            </li>
          ))}</ol>
        </li>
      ))}</ol>
      <form className="mt-10 rounded-[20px] border p-5" onSubmit={e => { e.preventDefault(); if (wish.trim()) change.mutate(); }}>
        <label htmlFor="wish" className="font-medium">Something not right?</label><p className="mt-1 leading-6 text-muted-foreground">Say what to add, drop or do differently, and the plan is changed.</p>
        <div className="relative mt-3"><textarea id="wish" value={wish} onChange={e => setWish(e.target.value)} disabled={change.isPending} maxLength={1000} rows={2} placeholder="Skip Docker, I use it every day" className={cn(field, 'field-sizing-content min-h-20 resize-none py-3 pr-14 leading-7')} /><Mic1 className="absolute top-1 right-1" onText={setWish} /></div>
        {change.error && <p role="alert" className="mt-2 text-coral">{change.error.message}</p>}
        <Button type="submit" variant="secondary" className="mt-3" disabled={!wish.trim()} busy={change.isPending}>{change.isPending ? 'Changing the plan' : 'Change the plan'}</Button>
      </form>
      {start.error && <p role="alert" className="mt-6 text-coral">{start.error.message}</p>}
      <div className="mt-8 flex items-center justify-between gap-4"><Button variant="ghost" disabled={change.isPending} onClick={() => go('skills')}><ArrowLeft />Back</Button><Button size="lg" disabled={change.isPending} onClick={() => start.mutate()}>Start building<ArrowRight /></Button></div>
    </>
  );
}
