'use client';

import { useId, type ReactNode } from 'react';
import { Field } from './ui/field';
import { Label } from './ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from './ui/select';

const emptyValue = '__echo_empty__';

export function Choice({label, value, onValueChange, children, required, quiet}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  required?: boolean;
  /** For a filter row, where the value says enough. */
  quiet?: boolean;
}) {
  const id = useId();
  return <Field className="choice-field gap-1.5">
    <Label htmlFor={id} className={quiet?'sr-only':undefined}>{label}</Label>
    <Select value={value || emptyValue} onValueChange={next=>onValueChange(next===emptyValue?'':next)} required={required}>
      <SelectTrigger id={id} className="w-full min-w-0"><SelectValue placeholder="Select an option"/></SelectTrigger>
      <SelectContent position="popper">{children}</SelectContent>
    </Select>
  </Field>;
}

export function ChoiceItem({value,children}: {value:string;children:ReactNode}) {
  return <SelectItem value={value || emptyValue}>{children}</SelectItem>;
}

export function ChoiceGroup({label,children}: {label:string;children:ReactNode}) {
  return <SelectGroup><SelectLabel>{label}</SelectLabel>{children}</SelectGroup>;
}
