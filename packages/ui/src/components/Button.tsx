import { forwardRef, type ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', type = 'button', className, ...rest },
  ref,
) {
  const cls = ['once-btn', variant !== 'secondary' && `once-btn--${variant}`, size === 'sm' && 'once-btn--sm', className];
  return <button ref={ref} type={type} className={cls.filter(Boolean).join(' ')} {...rest} />;
});
