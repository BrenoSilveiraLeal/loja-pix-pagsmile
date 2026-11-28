// Catálogo fixo no servidor: o preço NUNCA vem do cliente.
export const PRODUCTS = [
  {
    id: 'ebook-logica',
    name: 'E-book: Lógica de Programação do Zero',
    description: 'Guia prático com 60 exercícios resolvidos.',
    priceCents: 2990,
  },
  {
    id: 'curso-web',
    name: 'Mini-curso: Sites Responsivos com HTML e CSS',
    description: '8 aulas em vídeo + projeto final.',
    priceCents: 7990,
  },
  {
    id: 'mentoria',
    name: 'Mentoria de carreira (30 min)',
    description: 'Revisão de currículo e plano de estudos.',
    priceCents: 14990,
  },
];

export function findProduct(id) {
  return PRODUCTS.find((p) => p.id === id) ?? null;
}
