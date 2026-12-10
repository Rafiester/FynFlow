-- Phase 7/Timeline Refinement: independent explicit cell background color overrides
-- Values: NULL = inherit source/semantic tint, 'none' = explicit No Color override, '#RRGGBB' = custom fill color.
alter table public.manual_overrides
  add column if not exists cell_color text;

alter table public.manual_overrides
  drop constraint if exists manual_overrides_cell_color_check;

alter table public.manual_overrides
  add constraint manual_overrides_cell_color_check
  check (
    cell_color is null
    or cell_color = 'none'
    or cell_color ~ '^#[0-9A-Fa-f]{6}$'
  );
