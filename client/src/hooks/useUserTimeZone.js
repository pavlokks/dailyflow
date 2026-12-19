import { useEffect, useState } from 'react';
import api from '../services/api.js';
import { getBrowserTimeZone } from '../utils/dateTime.js';

export default function useUserTimeZone() {
  const [timeZone, setTimeZone] = useState(getBrowserTimeZone);

  useEffect(() => {
    let active = true;
    api.get('/auth/me').then(({ data }) => {
      if (active && data?.user?.timezone) setTimeZone(data.user.timezone);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  return timeZone;
}
