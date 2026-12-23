import { BellRing, CircleGauge, Hand, type LucideIcon, Pointer, RotateCw, Unplug } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'
import { TopBar } from '../components/Shell'
import { WatchFace, Wristwatch } from '../components/Wristwatch'
import { type Model, useModel } from '../hooks/useData'
import { useWatch } from '../hooks/useWatch'
import { relativeTime } from '../lib/format'
import { facesOn, moodOn } from '../watch/face'
import { openWatch } from '../watch/link'
import { moment } from '../watch/memory'
import { buildPlan } from '../watch/plan'
import { type Scene, openWrist } from '../watch/wrist'

const GUIDE = 'https://github.com/pruthvipanchal/Accretion#on-your-phone-and-watch'

/** What the watch would show right now, with your own habits on it. */
function usePreview(model: Model): Scene {
  return useMemo(() => {
    const plan = buildPlan({ ...model, seen: {} })
    return { faces: facesOn(plan, [], model.today), mood: moodOn(plan, [], model.today), ...moment() }
  }, [model])
}

export function WatchPage() {
  const model = useModel()
  return (
    <>
      <TopBar showBack title="Watch" />
      {model ? <About model={model} /> : null}
    </>
  )
}

function About({ model }: { model: Model }) {
  const scene = usePreview(model)
  return (
    <div className="watchpage">
      <Wristwatch label="Your habits on a Galaxy Watch8 Classic">
        <WatchFace wrist={openWrist(scene)} scene={scene} />
      </Wristwatch>
      <Status />
      <section className="card">
        <h2>How it works</h2>
        <ul className="howto">
          <How icon={RotateCw} title="Turn the bezel" text="Moves from habit to habit, in the order of your ring." />
          <How icon={Pointer} title="Tap" text="Logs the habit. For minutes, it starts a timer." />
          <How icon={Hand} title="Hold" text="Sets an exact amount, or makes it a rest day." />
          <How icon={BellRing} title="Reminders" text="Arrive on your wrist, with a Done button." />
          <How icon={CircleGauge} title="On the watch face" text="Add your ring to a watch face, or swipe to its tile." />
          <How icon={Unplug} title="Phone at home?" text="The watch keeps working. Both catch up when they meet, and nothing is counted twice." />
        </ul>
      </section>
    </div>
  )
}

const How = ({ icon: Icon, title, text }: { icon: LucideIcon; title: string; text: string }) => (
  <li>
    <Icon size={22} aria-hidden />
    <span>
      {title}
      <small>{text}</small>
    </span>
  </li>
)

function Status() {
  const { available, installed, connected, name, seenAt } = useWatch()
  if (__DEMO__) {
    return (
      <Lead title="Try it here" text="This sample has a watch that runs the real watch app’s rules. Turn its bezel and see your phone change.">
        <button className="btn btn--primary" onClick={openWatch}>
          Open the watch
        </button>
      </Lead>
    )
  }
  if (!available) {
    return (
      <Lead title="Your habits on your wrist" text="A browser can’t reach a watch, but the Android app can. It is this same app, and your habits come along when you sign in or restore a backup.">
        <a className="btn btn--primary" href={GUIDE} target="_blank" rel="noreferrer">
          Get the apps
        </a>
      </Lead>
    )
  }
  if (!installed) {
    return (
      <>
        <Lead title="Put it on your watch" text="You need the Accretion watch file, and the watch on the same Wi-Fi as this phone. This page changes by itself when the watch is found." />
        <ol className="card steps">
          <li>
            On the watch, open Settings, then About watch, then Software information. Tap <b>Software version</b> until it says developer mode is on.
          </li>
          <li>
            Go back to Settings, open Developer options, and turn on <b>ADB debugging</b> and <b>Wireless debugging</b>.
          </li>
          <li>
            On this phone, get <b>Wear Installer 2</b> from the Play Store. Pair it with the code the watch shows under Pair new device, then choose the watch file.
          </li>
          <li>Open Accretion on the watch. Afterwards, turn both debugging switches off again.</li>
        </ol>
      </>
    )
  }
  return (
    <Lead
      title={connected ? 'Connected' : 'Out of range'}
      tone={connected ? 'good' : undefined}
      text={[
        name && `${name}.`,
        connected ? 'Whatever you log on one shows up on the other.' : 'The watch keeps working, and both catch up when they meet.',
        seenAt && `Last check-in from the watch: ${relativeTime(seenAt)}.`,
      ]
        .filter(Boolean)
        .join(' ')}
    />
  )
}

const Lead = ({ title, text, tone, children }: { title: string; text: string; tone?: 'good'; children?: ReactNode }) => (
  <section className="watchpage__lead">
    <h2 data-tone={tone}>{title}</h2>
    <p>{text}</p>
    {children}
  </section>
)
