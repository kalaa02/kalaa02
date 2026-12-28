// Fiche fournisseur (création / modification), utilisée aussi depuis la fiche produit.
import {  useState } from 'react'
import {  Button, Field, Input, Modal } from '../components/ui'
import { act } from '../data/store'
import {  saveSupplier } from '../data/services'
import type {  Supplier } from '../domain/types'

export function SupplierModal({ onClose, supplier, onSaved }: { onClose: () => void; supplier?: Supplier; onSaved?: (id: string) => void }) {
  const [f, setF] = useState({ name: supplier?.name ?? '', phone: supplier?.phone ?? '', email: supplier?.email ?? '', address: supplier?.address ?? '', contactName: supplier?.contactName ?? '' })
  return (
    <Modal open onClose={onClose} title={supplier ? `Modifier ${supplier.name}` : 'Nouveau fournisseur'}
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button disabled={!f.name.trim()} onClick={() => {
        const id = act((d, c) => saveSupplier(d, c, f, supplier?.id).id, { success: supplier ? 'Fournisseur modifié.' : 'Fournisseur ajouté.' })
        if (id) { onSaved?.(id); onClose() }
      }}>{supplier ? 'Enregistrer' : 'Créer'}</Button></>}>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Raison sociale" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Téléphone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Contact"><Input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></Field>
        <Field label="E-mail"><Input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Adresse"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

