import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog, ConsentDialog, Dialog } from '../src/index';

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <Dialog open={open} title="Edit inputs" description="Change the shop address." onClose={() => { onClose(); setOpen(false); }}>
        <button>First</button>
        <input aria-label="Middle" />
        <button>Last</button>
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('is labelled by its title and described by its description', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open'));
    const d = screen.getByRole('dialog', { name: 'Edit inputs' });
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(d.getAttribute('aria-describedby')!)?.textContent).toBe('Change the shop address.');
  });

  it('moves focus into the dialog and traps Tab at both ends', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open'));
    const first = screen.getByText('First');
    const last = screen.getByText('Last');
    expect(document.activeElement).toBe(first);
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('pulls focus back when it escapes the dialog', () => {
    render(<Harness />);
    const opener = screen.getByText('Open');
    fireEvent.click(opener);
    opener.focus();
    expect(document.activeElement).toBe(screen.getByText('First'));
  });

  it('closes on Escape and restores focus to the opener', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const opener = screen.getByText('Open');
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByLabelText('Middle'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('renders nothing when closed', () => {
    render(<Dialog open={false} title="x" onClose={() => {}}>body</Dialog>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('ConfirmDialog', () => {
  const setup = () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog open title="Place the order?" confirmLabel="Place order" onConfirm={onConfirm} onCancel={onCancel}>
        This buys 3 items for $24.10.
      </ConfirmDialog>,
    );
    return { onConfirm, onCancel };
  };

  it('is an alertdialog that focuses Cancel first, so Enter never commits by accident', () => {
    setup();
    expect(screen.getByRole('alertdialog', { name: 'Place the order?' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('confirms only on the confirm button', () => {
    const { onConfirm, onCancel } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Place order' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('Escape cancels', () => {
    const { onConfirm, onCancel } = setup();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('ConsentDialog', () => {
  const preview = 'Order #4411\nTotal: $24.10\nShip to: Example Street 1';
  const setup = (quota = { used: 3, limit: 20 }) => {
    const onDecide = vi.fn();
    render(
      <ConsentDialog open recipeTitle="Bill to calendar" purpose="run" preview={preview} reason="On-device AI is not available" quota={quota} onDecide={onDecide} />,
    );
    return onDecide;
  };

  it('shows exactly what will be sent, the reason and the remaining quota', () => {
    setup();
    const d = screen.getByRole('dialog', { name: 'Send to cloud AI?' });
    expect(d.querySelector('pre')?.textContent).toBe(preview);
    expect(d.textContent).toContain('On-device AI is not available');
    expect(d.textContent).toContain('17 of 20 left');
  });

  it('setup consent covers one page, not the whole setup (configure asks per payload)', () => {
    render(<ConsentDialog open recipeTitle="Price alert" purpose="configure" preview="c1|price|24.99" reason="r" onDecide={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Send to cloud AI?' }).textContent).toContain('set it up for this page (each page that needs the cloud asks on its own)');
  });

  it('focuses "Don\'t send" first', () => {
    setup();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: "Don't send" }));
  });

  it('Send once → ok without remember', () => {
    const onDecide = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onDecide).toHaveBeenCalledWith({ ok: true });
  });

  it('remember + Send → always; remember + Don\'t send → never', () => {
    const onDecide = setup();
    fireEvent.click(screen.getByLabelText('Remember my choice for this automation'));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onDecide).toHaveBeenLastCalledWith({ ok: true, remember: 'always' });
    fireEvent.click(screen.getByRole('button', { name: "Don't send" }));
    expect(onDecide).toHaveBeenLastCalledWith({ ok: false, remember: 'never' });
  });

  it('Escape declines without remembering', () => {
    const onDecide = setup();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onDecide).toHaveBeenCalledWith({ ok: false });
  });

  it('disables Send when the quota is used up', () => {
    setup({ used: 20, limit: 20 });
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('dialog').textContent).toContain('cloud limit reached');
  });
});
