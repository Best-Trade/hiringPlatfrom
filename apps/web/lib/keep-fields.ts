import { startTransition, type FormEvent } from 'react';

/**
 * React 19 empties a `<form action>` once the action returns, even when it returned errors, and a `<select>` does not get
 * its choice back. Handing the data to the action ourselves leaves the form as the person filled it.
 * Use it next to `action={action}`, which still submits the form before the page's script has loaded.
 */
export function keepFields(action: (data: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => action(data));
  };
}
