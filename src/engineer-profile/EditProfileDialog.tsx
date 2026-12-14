import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { defaultPhoneCountry, invalidWorkPhone, parseWorkPhone } from '../../shared/work-phone';
import { hasPhotoSignature, photoTypes, validatePhoto, type ReviewProfileSettings } from './model';
import WorkPhoneInput from './WorkPhoneInput';

type ProfileEdits = Pick<ReviewProfileSettings, 'contact' | 'photo'>;

export default function EditProfileDialog({ settings, onSave, onClose, operational }: {
  settings: ReviewProfileSettings;
  onSave: (changes: ProfileEdits) => void | Promise<void>;
  onClose: () => void;
  operational?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const photoField = useRef<HTMLInputElement>(null);
  const contactField = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const saved = parseWorkPhone(settings.contact ?? '');
  const invalidSaved = Boolean(settings.contact?.trim() && !saved);
  const [country, setCountry] = useState(saved?.country ?? defaultPhoneCountry);
  const [contact, setContact] = useState(saved?.country ? saved.formatNational() : saved?.formatInternational() ?? settings.contact ?? '');
  const [needsEdit, setNeedsEdit] = useState(invalidSaved);
  const [photo, setPhoto] = useState<File>();
  const [photoError, setPhotoError] = useState<string>();
  const [contactError, setContactError] = useState<string | undefined>(invalidSaved ? 'The saved phone format is invalid. Correct it or clear the field.' : undefined);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) {
      element.showModal();
      contactField.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (photoError && !saving && dialog.current?.open) photoField.current?.focus();
  }, [photoError, saving]);

  async function save() {
    if (pending.current) return;
    const invalidPhoto = photo && validatePhoto(photo);
    const phone = parseWorkPhone(contact, country);
    const invalidContact = needsEdit ? contactError : contact.trim() && !phone ? invalidWorkPhone : undefined;
    setPhotoError(invalidPhoto);
    setContactError(invalidContact);
    if (invalidPhoto || invalidContact) {
      (invalidPhoto ? photoField.current : contactField.current)?.focus();
      return;
    }

    pending.current = true;
    setSaving(true);
    setSaveError(false);
    try {
      if (photo) {
        try {
          const bytes = new Uint8Array(await photo.slice(0, 12).arrayBuffer());
          if (!hasPhotoSignature(photo.type, bytes)) throw new Error('Invalid image signature');
          const image = await createImageBitmap(photo);
          image.close();
        } catch {
          if (dialog.current?.open) setPhotoError('This photo could not be opened. Choose a valid JPEG, PNG, or WebP image.');
          return;
        }
      }
      if (!dialog.current?.open) return;
      await onSave({ contact: phone?.number, photo: photo ?? settings.photo });
      dialog.current?.close();
    } catch {
      if (dialog.current?.open) {
        setSaveError(true);
      }
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <dialog className="profile-edit-dialog" ref={dialog} onClose={onClose} aria-labelledby="profile-edit-title"
    onCancel={event => { if (saving && operational) event.preventDefault(); }}>
    <header><h2 id="profile-edit-title">Edit Profile</h2>
      <button type="button" className="quiet-button" aria-label="Close profile editor" disabled={saving && operational} onClick={() => dialog.current?.close()}><X size={18} /></button>
    </header>
    <p>{operational ? 'Save your work phone. Secure photo storage is unavailable.'
      : 'Changes apply to the illustrative profile for this review session. Organization-managed details are read-only.'}</p>
    <form noValidate aria-busy={saving} onSubmit={event => { event.preventDefault(); void save(); }}>
      {!operational && <><label htmlFor="profile-photo">Profile photo</label>
      <input id="profile-photo" ref={photoField} type="file" accept={photoTypes.join(',')} disabled={saving}
        aria-invalid={!!photoError} aria-describedby={photoError ? 'profile-photo-error' : 'profile-photo-help'}
        onChange={event => {
          const next = event.target.files?.[0];
          setPhoto(next);
          setPhotoError(next && validatePhoto(next));
        }} />
      <small id="profile-photo-help">JPEG, PNG, or WebP · Up to 2 MB</small>
      {photoError && <p id="profile-photo-error" className="profile-error" role="alert">{photoError}</p>}</>}
      <WorkPhoneInput field={contactField} country={country} value={contact} disabled={saving} error={contactError}
        onCountry={next => {
          if (next === country) return;
          setCountry(next);
          const existing = Boolean(contact.trim());
          setNeedsEdit(existing);
          setContactError(existing ? 'Edit the number for the new country or clear the field.' : undefined);
        }}
        onChange={value => {
          setContact(value);
          const phone = parseWorkPhone(value);
          if (phone?.country) setCountry(phone.country);
          setNeedsEdit(false);
          setContactError(undefined);
          setSaveError(false);
        }}
        onBlur={() => {
          if (needsEdit || !contact.trim()) return;
          const phone = parseWorkPhone(contact, country);
          if (!phone) setContactError(invalidWorkPhone);
          else {
            setContact(phone.country ? phone.formatNational() : phone.formatInternational());
            setContactError(undefined);
          }
        }} />
      {saveError && <p className="profile-error" role="alert">Could not save the work phone. Try again.</p>}
      <footer>
        <button type="button" className="quiet-button" disabled={saving && operational} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="submit" className="action-button" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </footer>
    </form>
  </dialog>;
}
