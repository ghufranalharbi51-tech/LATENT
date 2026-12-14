import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import { getCountries, getCountryCallingCode, getExampleNumber, type CountryCode } from 'libphonenumber-js/max';
import examples from 'libphonenumber-js/examples.mobile.json';
import * as flags from 'country-flag-icons/react/3x2';
import { normalizePhoneDigits } from '../../shared/work-phone';

const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countries = getCountries().map(code => ({
  code, name: displayNames.of(code) ?? code, dial: '+' + getCountryCallingCode(code),
})).sort((a, b) => a.name.localeCompare(b.name));

function Flag({ code }: { code: CountryCode }) {
  const CountryFlag = flags[code as keyof typeof flags];
  return CountryFlag ? <CountryFlag aria-hidden="true" focusable="false" /> : <span aria-hidden="true">{code}</span>;
}

export default function WorkPhoneInput({ value, country, onCountry, onChange, onBlur, field, disabled, error }: {
  value: string; country: CountryCode;
  onCountry: (country: CountryCode) => void;
  onChange: (value: string) => void;
  onBlur: () => void;
  field: RefObject<HTMLInputElement | null>;
  disabled: boolean; error?: string;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const selected = countries.find(item => item.code === country)!;
  const search = normalizePhoneDigits(query).trim().toLowerCase();
  const matches = countries.filter(item => (item.name + ' ' + item.code + ' ' + item.dial).toLowerCase().includes(search));
  const focused = matches[activeIndex];
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => {
    if (open && focused) document.getElementById(listId + '-' + focused.code)?.scrollIntoView({ block: 'nearest' });
  }, [open, focused, listId]);

  function choose(code: CountryCode) {
    onCountry(code);
    setOpen(false);
    field.current?.focus();
  }

  return <>
    <label htmlFor="profile-contact">Work phone <span className="profile-phone-optional">(optional)</span></label>
    <div className="profile-phone" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
        <button ref={trigger} type="button" className="quiet-button profile-country-trigger" disabled={disabled}
          aria-label={'Dialing country: ' + selected.name + ' ' + selected.dial} aria-expanded={open}
          aria-controls={open ? listId : undefined} aria-haspopup="listbox"
          onClick={() => { setQuery(''); setActiveIndex(0); setOpen(!open); }}>
          <Flag code={selected.code} /><span>{selected.dial}</span><ChevronDown size={14} aria-hidden="true" />
        </button>
      <input id="profile-contact" ref={field} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" value={value}
        disabled={disabled} aria-invalid={!!error} aria-describedby={error ? 'profile-contact-error' : undefined}
        placeholder={getExampleNumber(country, examples)?.formatNational()}
        onChange={event => onChange(event.target.value)} onBlur={onBlur} />
        {open && <div className="profile-country-popup">
          <input ref={input} role="combobox" aria-label="Search countries or dialing codes" autoComplete="off"
            aria-autocomplete="list" aria-expanded="true" aria-controls={listId}
            aria-activedescendant={focused ? listId + '-' + focused.code : undefined}
            placeholder="Search countries" value={query}
            onChange={event => { setQuery(event.target.value); setActiveIndex(0); }}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
                trigger.current?.focus();
              } else if (event.key === 'Enter') {
                event.preventDefault();
                if (focused) choose(focused.code);
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                setActiveIndex(index => Math.max(0, Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))));
              }
            }} />
          <ul id={listId} role="listbox" aria-label="Countries and dialing codes">
            {matches.map((item, index) => <li key={item.code} id={listId + '-' + item.code}
              role="option" aria-selected={item.code === country} data-focused={index === activeIndex}
              onPointerDown={event => event.preventDefault()} onClick={() => choose(item.code)}>
              <Flag code={item.code} /><span>{item.name}</span><small>{item.dial}</small>
            </li>)}
          </ul>
          {!matches.length && <p role="status">No matching countries.</p>}
        </div>}
    </div>
    {error && <p id="profile-contact-error" className="profile-error" role="alert">{error}</p>}
  </>;
}
