import React, { useState } from 'react';
import { plainTitle } from '../utils/plainTitle';
import { AutoField } from './AutoField';

type Field = HTMLInputElement | HTMLTextAreaElement;
interface TitleFieldProps extends Omit<React.InputHTMLAttributes<Field>, 'value'> {
  value: string;
  /** Grows over several lines, for titles that may be long. */
  grows?: boolean;
}

/** A title that reads as plain text, and shows any markdown marks in it only while it is being edited. */
export function TitleField({ value, grows, onFocus, onBlur, ...props }: TitleFieldProps) {
  const [editing, setEditing] = useState(false);
  const field = {
    ...props,
    value: editing ? value : plainTitle(value),
    onFocus: (e: React.FocusEvent<Field>) => { setEditing(true); onFocus?.(e); },
    onBlur: (e: React.FocusEvent<Field>) => { setEditing(false); onBlur?.(e); },
  };
  return grows
    ? <AutoField {...(field as React.TextareaHTMLAttributes<HTMLTextAreaElement>)} />
    : <input type="text" autoComplete="off" {...field} />;
}
