export const educationPath = "/education";
export const manageEducationPath = "/admin/education";
export const newArticlePath = `${manageEducationPath}/new`;

export function articlePath(slug: string) {
  return `${educationPath}/${encodeURIComponent(slug)}`;
}

export function editArticlePath(id: string) {
  return `${manageEducationPath}/${id}`;
}
