/** Son açılan tahta (bu oturumda): "Okut" düğmesine basılı tutunca kilitleme kısayolu */
let last: { id: string; name: string } | null = null;

export const rememberBoard = (b: { id: string; name: string } | null) => {
  last = b;
};
export const lastBoard = () => last;
