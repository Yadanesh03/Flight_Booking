import { aircraftCreateSchema } from '@flight/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { createAircraft, fetchAdminAircraft, keys } from '../../api/endpoints';
import { Alert, Button, Card, ErrorState, errorMessage, Field, fieldErrors, Input, Spinner, zodFieldErrors } from '../../components/ui';
import { formatDate } from '../../lib/format';
import { showToast } from '../../lib/toast';

const EMPTY = { aircraftCode: '', model: '', layoutColumns: 'ABC-DEF', totalRows: '30', businessRows: '0' };

export function AdminAircraftPage() {
  const queryClient = useQueryClient();
  const aircraft = useQuery({ queryKey: keys.adminAircraft, queryFn: fetchAdminAircraft });
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const create = useMutation({
    mutationFn: createAircraft,
    onSuccess: async (created) => {
      showToast(`Aircraft ${created.aircraftCode} created with ${created.seatCount} seats.`, 'success');
      setForm(EMPTY);
      await queryClient.invalidateQueries({ queryKey: keys.adminAircraft });
    },
    onError: (error) => setErrors(fieldErrors(error))
  });

  const letters = form.layoutColumns.replaceAll('-', '').trim().length;
  const rows = Number(form.totalRows) || 0;
  const preview = letters * rows;

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const parsed = aircraftCreateSchema.safeParse({
      ...form,
      totalRows: Number(form.totalRows),
      businessRows: Number(form.businessRows)
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    create.mutate(parsed.data);
  };

  const set = (field: keyof typeof EMPTY) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  return (
    <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
      <Card className="lg:self-start">
        <h2 className="mb-4 text-lg font-semibold">New aircraft</h2>
        <form className="space-y-3" onSubmit={submit} noValidate>
          {create.isError && Object.keys(fieldErrors(create.error)).length === 0 && <Alert>{errorMessage(create.error)}</Alert>}
          <Field label="Aircraft code" error={errors['aircraftCode']} hint="e.g. VT-ABC">
            <Input value={form.aircraftCode} onChange={set('aircraftCode')} />
          </Field>
          <Field label="Model" error={errors['model']} hint="e.g. Airbus A320neo">
            <Input value={form.model} onChange={set('model')} />
          </Field>
          <Field label="Seat columns" error={errors['layoutColumns']} hint="Letters, with a dash for each aisle: ABC-DEF">
            <Input value={form.layoutColumns} onChange={set('layoutColumns')} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rows" error={errors['totalRows']}>
              <Input type="number" min={1} value={form.totalRows} onChange={set('totalRows')} />
            </Field>
            <Field label="Business rows" error={errors['businessRows']}>
              <Input type="number" min={0} value={form.businessRows} onChange={set('businessRows')} />
            </Field>
          </div>
          <p className="text-sm text-slate-600">Generates {preview} seats.</p>
          <Button type="submit" className="w-full" disabled={create.isPending}>
            {create.isPending ? 'Creating…' : 'Create aircraft'}
          </Button>
        </form>
      </Card>

      <div>
        <h1 className="mb-4 text-2xl font-semibold">Aircraft</h1>
        {aircraft.isPending ? (
          <Spinner />
        ) : aircraft.isError ? (
          <ErrorState error={aircraft.error} />
        ) : aircraft.data.length === 0 ? (
          <Card className="text-slate-600">No aircraft yet.</Card>
        ) : (
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Code</th>
                  <th className="px-4 py-2 font-medium">Model</th>
                  <th className="px-4 py-2 font-medium">Layout</th>
                  <th className="px-4 py-2 font-medium">Rows (business)</th>
                  <th className="px-4 py-2 font-medium">Seats</th>
                  <th className="px-4 py-2 font-medium">Created</th>
                </tr>
              </thead>
              <tbody>
                {aircraft.data.map((a) => (
                  <tr key={a.id} className="border-t border-slate-100">
                    <td className="px-4 py-2 font-mono font-medium">{a.aircraftCode}</td>
                    <td className="px-4 py-2">{a.model}</td>
                    <td className="px-4 py-2 font-mono">{a.layoutColumns}</td>
                    <td className="px-4 py-2">
                      {a.totalRows} ({a.businessRows})
                    </td>
                    <td className="px-4 py-2">{a.seatCount}</td>
                    <td className="px-4 py-2 text-slate-500">{formatDate(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </div>
  );
}
