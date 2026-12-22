// A photo imported in the renderer is its data: URL (build.mjs inlines it into app.js).
declare module '*.jpg' {
  const url: string;
  export default url;
}
