// What to press on an iPhone and in Finder, a screen for each step of the Setup Assistant's iPhone page (iphone_step.tsx),
// drawn as large as it is there, with what to press ringed. The names on them are made up.

import type { ReactNode } from 'react';
import { Glyph } from './icons.tsx';

export type PhoneShot = 'lists' | 'hold' | 'menu' | 'done' | 'airdrop' | 'mac' | 'cable' | 'finder' | 'encrypt' | 'now';

const Check = ({ size = 13 }: { size?: number }) => <Glyph name="check" size={size} strokeWidth={3} />;

// The top of an iPhone, or its foot.
const Phone = ({ foot, className = '', children }: { foot?: boolean; className?: string; children: ReactNode }) => (
  <div className={`ios ${foot ? 'foot' : 'head'} ${className}`}>
    <div className="ios-screen">
      {!foot && <div className="ios-bar"><b>9:41</b><i /><span><u /><u /><u /><em /></span></div>}
      {children}
      {foot && <i className="ios-home" />}
    </div>
  </div>
);
const Rows = ({ children }: { children: ReactNode }) => <div className="ios-rows">{children}</div>;
const App = ({ name, tone, glyph, aim, children }: { name: string; tone: string; glyph?: string; aim?: boolean; children?: ReactNode }) => (
  <span className="ios-app"><i className={tone}>{glyph ? <Glyph name={glyph} size={28} strokeWidth={1.8} /> : children}{aim && <s className="aim" />}</i>{name}</span>
);
const AirDrop = () => (
  <svg width="34" height="34" viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" aria-hidden>
    {[5, 9, 13].map((r) => <path key={r} d={`M${17 - r * 0.77} ${17 + r * 0.64}a${r} ${r} 0 1 1 ${r * 1.54} 0`} />)}<path d="M17 18.2 23 27H11z" fill="currentColor" stroke="none" />
  </svg>
);

// A Mac's window: Finder, with the iPhone in its sidebar.
function Finder({ aim }: { aim: 'finder' | 'encrypt' | 'now' }) {
  const on = aim !== 'finder';
  return (
    <div className="fw">
      <div className="fw-side">
        <div className="fw-lights"><i /><i /><i /></div>
        <small>Favorites</small>
        {['Recents', 'Applications', 'Documents', 'Downloads'].map((n) => <span key={n}><Glyph name={n === 'Recents' ? 'clock' : n === 'Downloads' ? 'download' : n === 'Documents' ? 'doc' : 'layers'} size={14} />{n}</span>)}
        <small>Locations</small>
        <span className={on ? 'on' : ''}><Glyph name="iphone" size={14} />iPhone{!on && <s className="aim" />}</span>
      </div>
      <div className="fw-main">
        {!on ? <div className="fw-files">{Array.from({ length: 8 }, (_, i) => <i key={i} />)}</div> : (
          <>
            <div className="fw-head"><Glyph name="iphone" size={34} strokeWidth={1.4} /><div><b>iPhone</b><em /></div></div>
            <div className="fw-tabs"><b>General</b><i /><i /><i /><i /></div>
            <div className="fw-form">
              <b>Backups:</b>
              <div>
                <span><i className="radio" />Back up your most important data on your iPhone to iCloud</span>
                <span><i className="radio on" />Back up all of the data on your iPhone to this Mac</span>
                <span className="fw-tick"><i className="box"><Check size={10} /></i>Encrypt local backup{aim === 'encrypt' && <s className="aim" />}</span>
                <span className="fw-buttons"><u>Back Up Now{aim === 'now' && <s className="aim" />}</u><u>Restore Backup…</u></span>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// mac: what this Mac is called, as AirDrop shows it.
export function PhonePicture({ of, mac }: { of: PhoneShot; mac?: string }) {
  return <div className={`ip-stage ${of}`} data-testid="iphone-picture" data-of={of} aria-hidden>{picture(of, mac)}</div>;
}
function picture(of: PhoneShot, mac = 'This Mac'): ReactNode {
  switch (of) {
    case 'lists': return (
      <Phone>
        <div className="ios-nav"><span className="ios-back"><Glyph name="chevronLeft" size={19} strokeWidth={2.6} />Lists<s className="aim" /></span><Glyph name="plus" size={21} strokeWidth={2.2} /></div>
        <h4>Contacts</h4>
        <div className="ios-find"><Glyph name="search" size={15} />Search</div>
        <div className="ios-names"><small>A</small>{['Amelia Hart', 'Andre Silva'].map((n) => <span key={n}>{n}</span>)}<small>C</small>{['Carla Ruiz', 'Chloe Martin'].map((n) => <span key={n}>{n}</span>)}</div>
      </Phone>
    );
    case 'hold':
    case 'menu': return (
      <Phone>
        <h4 className="low">Lists</h4>
        <Rows><span className="ios-held">All Contacts<Glyph name="chevronRight" size={13} />{of === 'hold' && <><s className="aim" /><i className="ios-finger" /></>}</span></Rows>
        {of === 'menu' && <div className="ios-menu"><span>Export<Glyph name="share" size={19} /><s className="aim" /></span></div>}
        <Rows><span>Family<Glyph name="chevronRight" size={13} /></span><span>Work<Glyph name="chevronRight" size={13} /></span></Rows>
      </Phone>
    );
    case 'done': return (
      <Phone>
        <div className="ios-nav"><span>Cancel</span><span className="ios-done">Done<s className="aim" /></span></div>
        <Rows>{['Name', 'Phone', 'Email', 'Birthday', 'Address'].map((n) => <span key={n}>{n}<Check size={16} /></span>)}</Rows>
      </Phone>
    );
    case 'airdrop': return (
      <Phone foot>
        <div className="ios-sheet">
          <div className="ios-apps"><App name="AirDrop" tone="blue" aim><AirDrop /></App><App name="Messages" tone="green" glyph="bubble" /><App name="Mail" tone="sky" glyph="envelope" /><App name="Notes" tone="sand" glyph="doc" /></div>
          <Rows><span>Copy</span><span>Save to Files</span></Rows>
        </div>
      </Phone>
    );
    case 'mac': return (
      <Phone foot>
        <div className="ios-sheet">
          <div className="ios-nav three"><span /><b>AirDrop</b><span className="ios-done">Done</span></div>
          <div className="ios-apps ios-near"><App name={mac} tone="mac" glyph="laptop" aim /></div>
        </div>
      </Phone>
    );
    case 'cable': return (
      <div className="ip-plug">
        <div className="ip-mac"><i /><u /></div>
        <i className="ip-wire" />
        <Phone>
          <div className="ios-ask"><b>Trust This Computer?</b><p>Your settings and data will be accessible from this computer.</p><span>Trust<s className="aim" /></span><span>Don’t Trust</span></div>
        </Phone>
      </div>
    );
    default: return <Finder aim={of} />;
  }
}
