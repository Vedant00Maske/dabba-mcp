// Landing page: bento hero from the user's wireframe (nav; left: title, media, text; centre: dish
// photos; right: card, text, CTA), then how an order goes, MCP clients and photo credits.
// Every number here is from the dataset or the server config: 3,000 dishes, 120 restaurants,
// 6 cities, 13 MCP tools, ₹2,000 second-confirmation threshold.
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { motion, MotionConfig } from 'motion/react';
import { basket, padlock, sieve, slow, terminal } from '@lucasmarkes/hairline';
import { Figure } from '../components/Figure';
import { ArrowRight, Check } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { btnPrimary, btnSecondary, card } from '../lib/ui';
import { Wordmark } from '../components/Layout';

type Photo = { file: string; name: string; credit: string; license: string; source: string };
// Wikimedia Commons; credits copied from data/enrichment/dish_facts.v1.json.
const PHOTOS: Photo[] = [
  {
    file: 'idli-sambar',
    name: 'Idli sambar',
    credit: 'Soumya dey at English Wikipedia',
    license: 'CC BY-SA 3.0',
    source: 'https://commons.wikimedia.org/wiki/File:Idli_Sambar.JPG',
  },
  {
    file: 'paneer-butter-masala',
    name: 'Paneer butter masala',
    credit: 'Charvi Kakwani',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Paneer_Makhani_Veggie.jpeg',
  },
  {
    file: 'pani-puri',
    name: 'Pani puri',
    credit: 'Sruthi612',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Pani_Puri1.JPG',
  },
  {
    file: 'chole-bhature',
    name: 'Chole bhature',
    credit: 'Dheerajk88',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Chole_Bhature_from_Nagpur.JPG',
  },
  {
    file: 'pav-bhaji',
    name: 'Pav bhaji',
    credit: 'Rupali Banarase',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Bambayya_Pav_bhaji.jpg',
  },
  {
    file: 'masala-dosa',
    name: 'Masala dosa',
    credit: 'Yakshitha',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Masala_Dosa_2023.jpg',
  },
];
const CARD_PHOTO = PHOTOS[5]!;

const MCP_SNIPPET = `{
  "mcpServers": {
    "twiggy": {
      "url": "https://<your-deployment>/mcp",
      "headers": { "Authorization": "Bearer tw_…" }
    }
  }
}`;

const tile = `${card} p-6`;
const rise = (i: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.4, delay: Math.min(i, 5) * 0.05, ease: [0.22, 1, 0.36, 1] as const },
});

function Tile({
  i,
  className = '',
  children,
}: {
  i: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div {...rise(i)} className={`${tile} lg:order-none ${className}`}>
      {children}
    </motion.div>
  );
}

function PhotoCell({ p, className }: { p: Photo; className: string }) {
  return (
    <figure className={`relative min-h-0 overflow-hidden rounded-lg bg-raised ${className}`}>
      <img
        src={`/dishes/${p.file}.jpg`}
        alt={p.name}
        className="absolute inset-0 h-full w-full object-cover"
        loading="eager"
      />
      <figcaption className="absolute bottom-2 left-2 rounded-md bg-canvas/80 px-2 py-0.5 text-xs text-fg-2">
        {p.name}
      </figcaption>
    </figure>
  );
}

function Tick({ children }: { children: ReactNode }) {
  return (
    <li className="inline-flex items-center gap-1 text-ok">
      <Check size={14} strokeWidth={1.75} aria-hidden />
      {children}
    </li>
  );
}

export function Landing() {
  const { profile } = useAuth();
  const cta = profile ? (
    <Link to="/chat" className={`${btnPrimary} w-full`}>
      Open Genie <ArrowRight size={16} strokeWidth={1.5} aria-hidden />
    </Link>
  ) : (
    <Link to="/signup" className={`${btnPrimary} w-full`}>
      Get started
    </Link>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-full">
        <header className="sticky top-0 z-30 border-b border-line bg-canvas/90 backdrop-blur-sm">
          <nav className="mx-auto flex h-16 max-w-[1440px] items-center gap-6 px-6 lg:px-8">
            <Link to="/">
              <Wordmark />
            </Link>
            <div className="ml-auto hidden items-center gap-6 text-sm text-fg-2 sm:flex">
              <a href="#how" className="transition-colors hover:text-fg">
                How it works
              </a>
              <a href="#agents" className="transition-colors hover:text-fg">
                For agents
              </a>
            </div>
            <div className="ml-auto flex items-center gap-4 sm:ml-0">
              {profile ? (
                <Link to="/chat" className={`${btnPrimary} h-9`}>
                  Open Genie
                </Link>
              ) : (
                <>
                  <Link to="/login" className="text-sm text-fg-2 transition-colors hover:text-fg">
                    Log in
                  </Link>
                  <Link to="/signup" className={`${btnPrimary} h-9`}>
                    Get started
                  </Link>
                </>
              )}
            </div>
          </nav>
        </header>

        <main className="mx-auto max-w-[1440px] px-6 lg:px-8">
          {/* Hero: columns become one reading-order stack on small screens */}
          <section className="flex flex-col gap-4 py-6 lg:grid lg:min-h-[min(calc(100svh-64px),860px)] lg:grid-cols-[1.2fr_1.25fr_0.85fr]">
            <div className="contents lg:flex lg:flex-col lg:gap-4">
              <Tile i={0} className="order-1 flex flex-col justify-end lg:flex-[1.6]">
                <h1 className="font-display text-[40px] leading-[1.05] tracking-[-0.02em] text-balance xl:text-[56px] xl:tracking-[-0.03em]">
                  Food ordering that checks every dish against your allergies
                </h1>
                <p className="mt-4 max-w-[36rem] text-lg leading-7 text-fg-2">
                  Tell Genie what you feel like. It searches 3,000 dishes from 120 restaurants in
                  six cities, builds your cart and waits for your yes before it orders.
                </p>
              </Tile>
              <Tile i={3} className="order-5 flex items-center gap-6 lg:flex-1">
                <div className="w-24 shrink-0 sm:w-36 lg:hidden xl:block xl:w-44">
                  <Figure mount={sieve} label="Sieves sorting dishes" />
                </div>
                <div>
                  <h2 className="text-base font-medium">Unsafe dishes never reach your list</h2>
                  <p className="mt-1 text-sm leading-5 text-fg-2">
                    Ones that usually contain your allergen ask you before they go in the cart.
                  </p>
                </div>
              </Tile>
              <Tile i={4} className="order-6 flex flex-col justify-center lg:flex-[0.6]">
                <h2 className="text-base font-medium">English, Hinglish or voice</h2>
                <p className="mt-1 text-sm leading-5 text-fg-2">
                  “Kuch halka sa lunch ke liye” works as well as “something light for lunch”.
                </p>
              </Tile>
            </div>

            <motion.div
              {...rise(1)}
              className={`${card} order-3 flex h-[480px] lg:order-none gap-2 p-2 lg:h-auto lg:min-h-0`}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <PhotoCell p={PHOTOS[0]!} className="flex-[5]" />
                <PhotoCell p={PHOTOS[1]!} className="flex-[4]" />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <PhotoCell p={PHOTOS[2]!} className="flex-1" />
                <PhotoCell p={PHOTOS[3]!} className="flex-1" />
                <PhotoCell p={PHOTOS[4]!} className="flex-1" />
              </div>
            </motion.div>

            <div className="contents lg:flex lg:flex-col lg:gap-4">
              <Tile i={2} className="order-4 flex flex-col p-4 lg:flex-[1.7]">
                <p className="px-1 text-xs text-muted">For a vegetarian with a peanut allergy</p>
                <img
                  src={`/dishes/${CARD_PHOTO.file}.jpg`}
                  alt={CARD_PHOTO.name}
                  className="mt-3 h-44 w-full rounded-lg object-cover lg:h-0 lg:min-h-28 lg:flex-1"
                />
                <div className="mt-3 flex items-start justify-between gap-3 px-1">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">Masala Dosa (Regular)</div>
                    <div className="text-xs text-muted">Chaat Hub 1 · Bengaluru</div>
                  </div>
                  <div className="text-sm tabular-nums">₹286</div>
                </div>
                <ul className="mx-1 mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-line pt-3 text-xs">
                  <Tick>Veg</Tick>
                  <Tick>No peanut</Tick>
                  <Tick>Open now</Tick>
                </ul>
              </Tile>
              <Tile i={4} className="order-7 flex flex-col justify-center lg:flex-[0.85]">
                <h2 className="text-base font-medium">Nothing is ordered until you say yes</h2>
                <p className="mt-1 text-sm leading-5 text-fg-2">
                  You see the total, arrival time and every check first. Orders above ₹2,000 ask
                  twice.
                </p>
              </Tile>
              <Tile i={5} className="order-2 flex flex-col justify-center gap-3 lg:flex-[0.55]">
                {cta}
                {!profile && (
                  <p className="text-center text-xs text-muted">
                    Have an account?{' '}
                    <Link to="/login" className="text-fg-2 transition-colors hover:text-fg">
                      Log in
                    </Link>
                  </p>
                )}
              </Tile>
            </div>
          </section>

          <section id="how" className="scroll-mt-16 py-24">
            <h2 className="font-display text-4xl tracking-[-0.02em]">How an order goes</h2>
            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {[
                {
                  fig: <Figure mount={basket} className="w-40" label="A basket" />,
                  title: 'Genie fills the cart',
                  text: 'Ask for changes in the chat or use the steppers in the cart. Both stay in sync.',
                },
                {
                  fig: <Figure mount={padlock} className="w-40" label="A padlock" />,
                  title: 'You confirm the preview',
                  text: 'Total, arrival time, delivery address and the diet and allergy checks, in one card.',
                },
                {
                  fig: <Figure mount={slow} className="w-40" label="Crates on a belt" />,
                  title: 'Track it live',
                  text: 'The order moves from placed to delivered on screen as the restaurant updates it.',
                },
              ].map((s) => (
                <div key={s.title} className={tile}>
                  <div className="flex justify-center py-2">{s.fig}</div>
                  <h3 className="mt-4 text-base font-medium">{s.title}</h3>
                  <p className="mt-1 text-sm leading-5 text-fg-2">{s.text}</p>
                </div>
              ))}
            </div>
          </section>

          <section
            id="agents"
            className="grid scroll-mt-16 items-center gap-10 border-t border-line py-24 lg:grid-cols-2"
          >
            <div className="min-w-0">
              <h2 className="font-display text-4xl tracking-[-0.02em]">
                Order from Claude, Cursor or any MCP client
              </h2>
              <p className="mt-4 max-w-[36rem] text-lg leading-7 text-fg-2">
                Create a token in settings and paste one config block. The 13 MCP tools run the same
                diet, allergy and confirmation checks as Genie.
              </p>
              <Link
                to={profile ? '/settings/connect' : '/signup'}
                className={`${btnSecondary} mt-6`}
              >
                {profile ? 'Create a token' : 'Create an account'}
              </Link>
            </div>
            <div className={`${card} flex min-w-0 items-center gap-6 p-4 sm:p-6`}>
              <div className="hidden w-40 shrink-0 sm:block">
                <Figure mount={terminal} label="A terminal" />
              </div>
              <pre className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-line bg-deep p-4 font-mono text-xs leading-5 text-fg-2">
                {MCP_SNIPPET}
              </pre>
            </div>
          </section>
        </main>

        <footer className="border-t border-line">
          <div className="mx-auto flex max-w-[1440px] flex-col gap-4 px-6 py-10 text-xs text-muted lg:flex-row lg:justify-between lg:px-8">
            <Wordmark />
            <p className="max-w-3xl leading-5">
              Photos from Wikimedia Commons:{' '}
              {PHOTOS.map((p, i) => (
                <span key={p.file}>
                  <a
                    href={p.source}
                    target="_blank"
                    rel="noreferrer"
                    className="underline decoration-line-strong underline-offset-2 transition-colors hover:text-fg-2"
                  >
                    {p.name}
                  </a>{' '}
                  by {p.credit} ({p.license}){i < PHOTOS.length - 1 ? ', ' : '.'}
                </span>
              ))}
            </p>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
