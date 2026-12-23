// Landing page: bento hero from the user's wireframe (nav; left: title, media, text; centre: dish
// photos; right: card, text, CTA), then how an order goes, MCP clients and photo credits.
// Every number here is from the dataset or the server config: 3,000 dishes, 120 restaurants,
// 6 cities, 13 MCP tools, ₹2,000 second-confirmation threshold.
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react';
import { basket, padlock, sieve, slow, terminal } from '@lucasmarkes/hairline';
import { Figure } from '../components/Figure';
import { ArrowRight, Check } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { btnPrimary, btnSecondary, card } from '../lib/ui';
import { PublicNav, Wordmark } from '../components/Layout';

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
  {
    file: 'butter-chicken',
    name: 'Butter chicken',
    credit: 'Yuvraj Singh 97',
    license: 'CC BY-SA 4.0',
    source:
      'https://commons.wikimedia.org/wiki/File:Butter_Chicken_%26_Butter_Naan_-_Home_-_Chandigarh_-_India_-_0006.jpg',
  },
  {
    file: 'hyderabadi-chicken-biryani',
    name: 'Hyderabadi chicken biryani',
    credit: 'Garrett Ziegler from New York, United States',
    license: 'CC BY 2.0',
    source: 'https://commons.wikimedia.org/wiki/File:Hyderabadi_Chicken_Biryani.jpg',
  },
  {
    file: 'vada-pav',
    name: 'Vada pav',
    credit: 'Rutvi Mistry',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Vada_Pav-Indian_street_food.JPG',
  },
  {
    file: 'gulab-jamun',
    name: 'Gulab jamun',
    credit: 'Sapra5379',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Gulab-jamun-wallpaper-1.jpg',
  },
  {
    file: 'dal-makhani',
    name: 'Dal makhani',
    credit: 'Radhikamprabhu82',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Punjabi_style_Dal_Makhani.jpg',
  },
  {
    file: 'medu-vada',
    name: 'Medu vada',
    credit: 'Lubnakarim06',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Medu_Vada.JPG',
  },
  {
    file: 'chicken-kathi-roll',
    name: 'Chicken kathi roll',
    credit: 'Satyajit Dhawale (Satyajit888)',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Kolkata_Rolls.jpg',
  },
  {
    file: 'rasmalai',
    name: 'Rasmalai',
    credit: 'Shaharbano',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Ras_Malai_2.JPG',
  },
  {
    file: 'bhel-puri',
    name: 'Bhel puri',
    credit: 'Barry Pousman from New York, NY',
    license: 'CC BY 2.0',
    source: 'https://commons.wikimedia.org/wiki/File:Behael_Puri_(6105489342).jpg',
  },
  {
    file: 'kadai-paneer',
    name: 'Kadai paneer',
    credit: 'Koynadalmia',
    license: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Kadai_Paneer-Delhi-12.jpg',
  },
];
const CARD_PHOTO = PHOTOS[5]!;
// The collage rotates through every photo except the card's.
const POOL = PHOTOS.filter((p) => p !== CARD_PHOTO);
const CELLS = 5;
const CELL_ORDER = [0, 3, 1, 4, 2]; // scattered, so neighbours never change back to back
const SWAP_MS = 2500;

type Collage = { shown: number[]; next: number; step: number; version: number[] };

// Every SWAP_MS one cell takes the next photo in the pool that is not already on screen.
function useCollage(): Collage {
  const reduce = useReducedMotion();
  const [state, setState] = useState<Collage>({
    shown: [0, 1, 2, 3, 4],
    next: CELLS,
    step: 0,
    version: Array(CELLS).fill(0),
  });
  useEffect(() => {
    for (const p of POOL) new Image().src = `/dishes/${p.file}.jpg`;
  }, []);
  useEffect(() => {
    if (reduce) return;
    const id = setInterval(() => {
      if (document.hidden) return;
      setState(({ shown, next, step, version }) => {
        let n = next % POOL.length;
        while (shown.includes(n)) n = (n + 1) % POOL.length;
        const cell = CELL_ORDER[step % CELLS]!;
        return {
          shown: shown.map((v, i) => (i === cell ? n : v)),
          next: n + 1,
          step: step + 1,
          version: version.map((v, i) => (i === cell ? v + 1 : v)),
        };
      });
    }, SWAP_MS);
    return () => clearInterval(id);
  }, [reduce]);
  return state;
}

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

const swap = { duration: 1.1, ease: [0.22, 1, 0.36, 1] as const };

// The incoming photo fades in on top of the outgoing one (higher z-index), settling from a slight
// zoom; the outgoing one leaves only once it is covered, so the cell never dims mid-swap.
function PhotoCell({ p, z, className }: { p: Photo; z: number; className: string }) {
  return (
    <figure className={`relative min-h-0 overflow-hidden rounded-lg bg-raised ${className}`}>
      <div className="absolute inset-0 isolate">
        <AnimatePresence initial={false}>
          <motion.img
            key={p.file}
            src={`/dishes/${p.file}.jpg`}
            alt={p.name}
            style={{ zIndex: z }}
            className="absolute inset-0 h-full w-full object-cover"
            initial={{ opacity: 0, scale: 1.08 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, transition: { duration: 0, delay: swap.duration } }}
            transition={swap}
          />
        </AnimatePresence>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.figcaption
          key={p.file}
          className="absolute bottom-2 left-2 rounded-md bg-canvas/80 px-2 py-0.5 text-xs text-fg-2"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.25, ease: swap.ease }}
        >
          {p.name}
        </motion.figcaption>
      </AnimatePresence>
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
  const collage = useCollage();
  const cell = (i: number, className: string) => (
    <PhotoCell p={POOL[collage.shown[i]!]!} z={collage.version[i]!} className={className} />
  );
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
        <PublicNav />

        <main className="mx-auto max-w-[1440px] px-6 pt-[72px] lg:px-8">
          {/* Hero: columns become one reading-order stack on small screens */}
          <section className="flex flex-col gap-4 py-6 lg:grid lg:min-h-[min(calc(100svh-72px),860px)] lg:grid-cols-[1.2fr_1.25fr_0.85fr]">
            <div className="contents lg:flex lg:flex-col lg:gap-4">
              <Tile i={0} className="order-1 flex flex-col justify-end lg:flex-[1.6]">
                <h1 className="font-display text-[64px] leading-[0.92] xl:text-[88px]">
                  <span className="block">Crave it.</span>
                  <span className="block">Say it.</span>
                  <span className="block text-accent">Done.</span>
                </h1>
                <p className="mt-5 max-w-[36rem] text-lg leading-7 text-fg-2">
                  Tell Genie what you feel like, in English, Hinglish or voice. It picks from 3,000
                  dishes across 120 restaurants, skips what you can't eat and orders only when you
                  say yes.
                </p>
              </Tile>
              <Tile i={3} className="order-5 flex items-center gap-6 lg:flex-1">
                <div className="w-24 shrink-0 sm:w-36 lg:hidden xl:block xl:w-44">
                  <Figure mount={sieve} label="Sieves sorting dishes" />
                </div>
                <div>
                  <h2 className="text-base font-medium text-balance">
                    Your allergens don't make the cut
                  </h2>
                  <p className="mt-1 text-sm leading-5 text-fg-2">
                    Dishes with them are filtered out. Ones that often contain them ask you first.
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
                {cell(0, 'flex-[5]')}
                {cell(1, 'flex-[4]')}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                {cell(2, 'flex-1')}
                {cell(3, 'flex-1')}
                {cell(4, 'flex-1')}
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
                <h2 className="text-base font-medium">No yes, no order</h2>
                <p className="mt-1 text-sm leading-5 text-fg-2">
                  You see the total, the arrival time and every check first. Over ₹2,000, Genie asks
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

          <section id="how" className="scroll-mt-24 py-24">
            <h2 className="font-display text-5xl">How an order goes</h2>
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
            className="grid scroll-mt-24 items-center gap-10 border-t border-line py-24 lg:grid-cols-2"
          >
            <div className="min-w-0">
              <h2 className="font-display text-5xl">Order from Claude, Cursor or any MCP client</h2>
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
          <div className="mx-auto flex max-w-[1440px] flex-col gap-4 px-6 py-8 text-xs text-muted sm:flex-row sm:items-start sm:justify-between lg:px-8">
            <Wordmark />
            {/* CC BY-SA requires naming each author, so the list stays, folded away */}
            <details className="group sm:max-w-xl sm:text-right">
              <summary className="cursor-pointer list-none transition-colors hover:text-fg-2 [&::-webkit-details-marker]:hidden">
                Dish photos from Wikimedia Commons ·{' '}
                <span className="underline decoration-line-strong underline-offset-2">
                  <span className="group-open:hidden">Show credits</span>
                  <span className="hidden group-open:inline">Hide credits</span>
                </span>
              </summary>
              <ul className="mt-3 flex flex-col gap-1 leading-5 sm:items-end">
                {PHOTOS.map((p) => (
                  <li key={p.file}>
                    <a
                      href={p.source}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-line-strong underline-offset-2 transition-colors hover:text-fg-2"
                    >
                      {p.name}
                    </a>{' '}
                    by {p.credit}, {p.license}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
