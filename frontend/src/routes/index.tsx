import { useQuery } from "@tanstack/react-query";
import { createRoute, Link } from "@tanstack/react-router";
import { rootRoute } from "./root";
import { fetchMe } from "../api/client";
import { EndMark } from "../components/Layout";
import {
	APPLICATION_TERM_KEY,
	applicationWindow,
	formatCents,
	formatLongDate,
	formatTermDates,
	termByKey,
	termFormatSentence,
	termWeeks,
	type ApplicationWindow,
} from "@rp2/shared";

/*
 * Everything on this page describes the round families can apply to
 * (APPLICATION_TERM_KEY) and reads its dates, format and price from the term
 * registry, so the next round is a change to terms.ts rather than a rewrite
 * of this page. Three states: not yet open, open, and closed after the
 * deadline. No decision date is given anywhere, by design.
 */
const TERM = termByKey(APPLICATION_TERM_KEY);
const CLOSES = TERM.applicationsClose ? formatLongDate(TERM.applicationsClose) : null;

function IndexPage() {
	const me = useQuery({ queryKey: ["me"], queryFn: fetchMe });
	const signedIn = !!me.data;
	const round = applicationWindow();

	return (
		<>
			<Hero signedIn={signedIn} round={round} />
			<main className="max-w-3xl mx-auto px-6">
				<About />
				<Week />
				<WhoItsFor round={round} />
				<Admissions round={round} />
				<Tuition />
			</main>
			<ClosingCTA signedIn={signedIn} round={round} />
		</>
	);
}

function Hero({ signedIn, round }: { signedIn: boolean; round: ApplicationWindow }) {
	return (
		<section
			className="relative border-b border-rule overflow-hidden"
			style={{
				backgroundImage:
					"linear-gradient(rgba(15,31,23,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(15,31,23,0.045) 1px, transparent 1px)",
				backgroundSize: "2.2rem 2.2rem",
			}}
		>
			<div className="max-w-3xl mx-auto px-6 py-16 md:py-24">
				<p className="smallcaps text-accent mb-6">
					The Ross Mathematics Program · Online · {TERM.label}
				</p>
				<h1 className="font-serif font-bold text-[clamp(4rem,10vw,6.5rem)] leading-none tracking-tight">
					ℝℙ²
				</h1>
				<p className="mt-6 text-[clamp(1.15rem,2.4vw,1.4rem)] leading-snug max-w-[32ch]">
					A {numberWord(termWeeks(TERM.key))}-week experience of proof-based
					mathematics for high-school students. Our next term runs{" "}
					{formatTermDates(TERM.key)}.
				</p>
				<WindowNote round={round} />
				<div className="mt-8 flex flex-wrap gap-4">
					<PrimaryAction signedIn={signedIn} round={round} />
					<Link to="/courses" className="btn btn-ghost no-underline">
						See the courses
					</Link>
				</div>
				{round === "open" && <ReturningNote />}
			</div>
		</section>
	);
}

function WindowNote({ round }: { round: ApplicationWindow }) {
	const [label, body] =
		round === "open"
			? [
					`${TERM.label} applications are open`,
					CLOSES ? `Apply by ${CLOSES}.` : "Apply now.",
				]
			: round === "closed"
				? [
						`${TERM.label} applications are closed`,
						`Applications closed on ${CLOSES}. Thank you to everyone who applied.`,
					]
				: [
						`${TERM.label} applications open soon`,
						CLOSES
							? `Applications will be open until ${CLOSES}. Check back here shortly.`
							: "Check back here shortly.",
					];
	return (
		<div className="mt-8 max-w-[44ch] pl-5 py-4 pr-5 bg-accent-soft border-l-2 border-accent">
			<span className="smallcaps text-accent block mb-1">{label}</span>
			{body}
		</div>
	);
}

// The spec's wording. Returning families must not make a second account:
// their history is what routes them to the right form.
function ReturningNote() {
	return (
		<p className="mt-4 text-sm text-ink/85 max-w-[44ch]">
			Applied before or taken an RP2 course? Log in with your existing
			account. Please don&rsquo;t create a new one.
		</p>
	);
}

// One button. Signing in is how everyone, new or returning, reaches the
// right application; the site decides which form they see.
function PrimaryAction({ signedIn, round }: { signedIn: boolean; round: ApplicationWindow }) {
	if (signedIn) {
		return (
			<Link to="/status" className="btn btn-primary no-underline">
				Go to my account →
			</Link>
		);
	}
	return (
		<Link to="/auth/request" className="btn btn-primary no-underline">
			{round === "open" ? "Apply" : "Sign in"}
		</Link>
	);
}

function numberWord(n: number): string {
	return ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"][n] ?? String(n);
}

function SectionHead({
	n,
	children,
}: {
	n: number;
	children: React.ReactNode;
}) {
	return (
		<div className="flex items-baseline gap-4 mb-5">
			<span className="smallcaps text-accent whitespace-nowrap">§{n}</span>
			<h2 className="font-serif text-[1.7rem] font-semibold leading-tight">
				{children}
			</h2>
		</div>
	);
}

function Note({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<div className="mt-5 pl-5 py-4 pr-5 bg-accent-soft border-l-2 border-accent">
			<span className="smallcaps text-accent block mb-1">{label}</span>
			<div>{children}</div>
		</div>
	);
}

function About() {
	return (
		<section id="about" className="pt-14">
			<SectionHead n={1}>What is&hellip; ℝℙ²?</SectionHead>
			<p>
				ℝℙ² is the real projective plane &mdash; where every two points meet in
				a line. Online. The Ross Program, extended with (on)line at infinity.
			</p>
			<p className="mt-4">
				More seriously, this is our way of bringing the{" "}
				<b>Ross Mathematics Program</b> (running since 1957!) to more people
				during the academic year. We&rsquo;re taking our usual approach of
				&ldquo;thinking deeply of simple things&rdquo; and offering that
				experience during the school year.
			</p>
			<p className="mt-4">
				Like the summer program, each online academic-year course is organized
				around problem sets. The problem sets are written so that you discover
				the mathematics yourself instead of reading it out of a textbook. You
				spend the week working on the problems, you&rsquo;ll meet once a week
				with your group and a graduate-student mentor to do math together, and
				you&rsquo;ll turn in written proofs, which we read carefully and return
				with comments. It'll be really fun.
			</p>
			<p className="mt-4">
				There aren&rsquo;t lectures to watch. It&rsquo;s a seminar: a group of
				people doing math together for {numberWord(termWeeks(TERM.key))} weeks.
			</p>
			<EndMark />
		</section>
	);
}

function Week() {
	const hours = TERM.problemSessionMinutes / 60;
	const rows: [string, React.ReactNode][] = [
		[
			Number.isInteger(hours) ? `${hours} hours · problem session` : `${TERM.problemSessionMinutes} min · problem session`,
			<>
				<b>Problem session.</b> Your mentor talks for maybe twenty or thirty
				minutes &mdash; a review, some discussion, new ideas &mdash; and then we
				split into small groups and work on problems for the rest of the
				session. Most of it is you doing math out loud with other people.
			</>,
		],
		[
			!TERM.officeHoursMinutes
				? "Office hours"
				: Number.isInteger(TERM.officeHoursMinutes / 60)
					? `${TERM.officeHoursMinutes / 60} hours · office hours`
					: `${TERM.officeHoursMinutes} min · office hours`,
			<>
				<b>Office hours.</b> Come if you&rsquo;re stuck on the problem set, or
				if you&rsquo;re ahead and want harder problems, or if you just want to
				talk about math for a while.
			</>,
		],
		...(TERM.oralQuiz
			? ([
					[
						`Every other week · ${TERM.oralQuiz.minutes} min`,
						<>
							<b>Group oral quiz.</b> A {TERM.oralQuiz.minutes}-minute oral quiz
							in a small group, every other week: {numberWord(TERM.oralQuiz.count)}{" "}
							in the term.
						</>,
					],
				] as [string, React.ReactNode][])
			: []),
		[
			"Your own time",
			<>
				<b>The problem set.</b> This is really the point of the experience. You
				write down your ideas, write up (!) your solutions, and turn it in each
				week; your mentor and course assistants respond with comments on your
				math and on your writing. It is such a wonderful thing to get feedback
				on your work and on your writing.
			</>,
		],
		[
			"Everything else",
			<>
				<b>The community.</b> A Discord server connects students across all the
				courses, and we run some program-wide things during the term: guest
				talks, a panel on college and math careers, student showcases, a few
				games.
			</>,
		],
	];
	return (
		<section id="week" className="pt-14">
			<SectionHead n={2}>A week at ℝℙ²</SectionHead>
			<p>
				Each course meets at a fixed weekly time, which we set once we know
				when admitted students are actually available.
			</p>
			<div className="mt-6 border-t border-rule">
				{rows.map(([when, what], i) => (
					<div
						key={i}
						className="grid gap-x-5 gap-y-1 md:grid-cols-[11rem_1fr] py-4 border-b border-rule"
					>
						<div className="font-sans text-sm text-accent pt-1">{when}</div>
						<div>{what}</div>
					</div>
				))}
			</div>
			<p className="mt-5">
				{termFormatSentence(TERM.key)} On top of that, however long you give
				the problem set: the students who give the problems plenty of time are
				the ones who get the most out of the experience.
			</p>
			<EndMark />
		</section>
	);
}

function WhoItsFor({ round }: { round: ApplicationWindow }) {
	return (
		<section id="who" className="pt-14">
			<SectionHead n={3}>Who it&rsquo;s for</SectionHead>
			<p>
				High-school students, anywhere in the world, who want to dig into some
				math. <b>You do not need to have written proofs before.</b> Some Ross
				participants arrive with a lot of competition experience or a previous
				proof course; others write their first proofs with us.
			</p>
			<p className="mt-4">
				The thing we actually look for is whether you like being stuck &mdash;
				whether you&rsquo;ll sit with a problem for a really long time. If you
				have ever been unable to put a math problem down even while you were
				stuck, we hope you&rsquo;ll apply{round === "closed" ? " next time" : ""}.
			</p>
			<Note label="Relationship to the residential program">
				ℝℙ² is a separate activity from the residential, in-person summer
				program, which remains our flagship experience. Doing the online program
				is not required for residential admission and doesn&rsquo;t guarantee it
				&mdash; but we want to bring this sort of experience to more people, and
				ℝℙ² is our way to keep Ross going during the academic year.
			</Note>
			<EndMark />
		</section>
	);
}

function Admissions({ round }: { round: ApplicationWindow }) {
	const items: [string, React.ReactNode][] = [
		[
			round === "open" ? `Now – ${CLOSES}` : (CLOSES ?? "Soon"),
			<>
				{round === "closed"
					? "Applications closed."
					: round === "open"
						? "Applications are open until the end of the day, US Eastern time. There is one deadline."
						: "Application deadline: the end of the day, US Eastern time. There is one deadline."}
			</>,
		],
		[
			formatLongDate(TERM.start),
			<>Classes start.</>,
		],
		[
			formatLongDate(TERM.end),
			<>The term ends, after {numberWord(termWeeks(TERM.key))} weeks.</>,
		],
	];
	return (
		<section id="admissions" className="pt-14 scroll-mt-24">
			<SectionHead n={4}>Admissions &amp; dates</SectionHead>
			<p>
				The application is short &mdash; we know you are busy. We ask for
				basic information, a transcript, your weekly availability, your course
				preferences, and a few short written answers about how you think about
				math: what you do when you&rsquo;re stuck, how you work with other
				people. There is no entrance exam. (Those are difficult, anyway, in the
				age of AI.) We read what you write, and we use the whole pool of
				applications to decide which courses to run and when sections meet.
			</p>
			<p className="mt-4">
				Applied before, or taking an ℝℙ² course now? Sign in with the account
				you already have. If you applied before you can reuse your earlier
				essays; if you&rsquo;ve taken a course with us, you&rsquo;ll answer a
				short reflection on it as well.
			</p>
			<ol className="mt-6 border-l-2 border-rule pl-6 space-y-6">
				{items.map(([d, t], i) => (
					<li key={i} className="relative">
						<span
							aria-hidden
							className="absolute -left-[calc(1.5rem+5px)] top-2 w-[9px] h-[9px] rounded-full bg-accent"
						/>
						<div className="font-sans text-sm text-accent">{d}</div>
						<div className="mt-1">{t}</div>
					</li>
				))}
			</ol>
			<EndMark />
		</section>
	);
}

function Tuition() {
	return (
		<section id="tuition" className="pt-14 pb-14 scroll-mt-24">
			<SectionHead n={5}>Tuition &amp; financial aid</SectionHead>
			<p>
				Tuition for the {numberWord(termWeeks(TERM.key))}-week {TERM.label} term
				is <b>{formatCents(TERM.tuitionCents)}</b>. That covers our costs:
				instruction, materials, feedback, and community programming.
			</p>
			<p className="mt-4">
				If the cost is a problem, apply anyway. We have need-based aid &mdash;{" "}
				<b>up to and including full scholarships</b> &mdash; and admissions are{" "}
				<b>need-blind</b>, so asking for aid has no effect on whether you get
				in. There is a simple aid request built into the application. Parents
				and guardians are welcome to email us with questions anytime.
			</p>
			<EndMark />
		</section>
	);
}

function ClosingCTA({ signedIn, round }: { signedIn: boolean; round: ApplicationWindow }) {
	return (
		<div className="border-t border-rule bg-accent-soft mt-14">
			<div className="max-w-3xl mx-auto px-6 py-14 text-center">
				<h2 className="font-serif text-3xl font-semibold">
					Think deeply of simple things.
				</h2>
				<p className="mt-3 text-ink/85">
					{TERM.label} runs {formatTermDates(TERM.key)}.
					<br />
					{round === "open"
						? `Applications are open until ${CLOSES}.`
						: round === "closed"
							? "Applications for it have closed."
							: "Applications open soon."}
				</p>
				<div className="mt-6 flex justify-center flex-wrap gap-4">
					<PrimaryAction signedIn={signedIn} round={round} />
				</div>
				<p className="mt-8 text-sm text-muted">
					Questions? Write to us at{" "}
					<a
						href="mailto:ross@rossprogram.org"
						className="font-sans text-ink no-underline hover:underline"
					>
						ross@rossprogram.org
					</a>
					.
				</p>
			</div>
		</div>
	);
}

export const indexRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/",
	component: IndexPage,
});
