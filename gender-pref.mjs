// Which avatar the fitting room puts the clothes on.
//
// The choice is made once, in the app's onboarding, and stored with the rest of
// the app profile in this browser. The fitting room reads the same record, so a
// product, a saved look or the closet all open on the avatar the owner picked.
// A `?gender=` in the link still wins, so a single model can be tested or shared
// without touching what the browser remembers.
export const GENDERS = [['female', '여성'], ['male', '남성']];
export const GENDER_STATE_KEY = 'selfit-app-v1';

export function isGender(value) {
  return value === 'female' || value === 'male';
}

export function readGender() {
  try {
    const stored = JSON.parse(localStorage.getItem(GENDER_STATE_KEY) || 'null');
    const saved = stored && stored.profile ? stored.profile.gender : null;
    if (isGender(saved)) return saved;
  } catch { /* A blocked or full storage falls back to the studio default. */ }
  return 'female';
}

export function writeGender(gender) {
  if (!isGender(gender)) return false;
  try {
    const stored = JSON.parse(localStorage.getItem(GENDER_STATE_KEY) || 'null');
    const state = stored && typeof stored === 'object' ? stored : {};
    state.profile = {...(state.profile || {}), gender};
    localStorage.setItem(GENDER_STATE_KEY, JSON.stringify(state));
    return true;
  } catch { return false; }
}

export function genderFromQuery(search = typeof location !== 'undefined' ? location.search : '') {
  const value = new URLSearchParams(search || '').get('gender');
  return isGender(value) ? value : null;
}

// The link wins over the saved choice, which wins over the studio default.
export function resolveGender(search) {
  return genderFromQuery(search) || readGender();
}

export function genderName(gender) {
  return (GENDERS.find(([id]) => id === gender) || GENDERS[0])[1];
}

// The avatar each gender fits on: the same tapes the 3D bodies were cut to.
export const AVATARS = {female: {height: 163.5}, male: {height: 174.5}};
