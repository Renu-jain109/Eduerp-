# EduERP Frontend Build Instructions

## 🎯 Important: This Project Uses Node.js v24.15.0 Locally

**This project requires Node v24.15.0+** but you have v18 globally (which you need for other projects).

**Solution:** A local Node v24.15.0 is installed in `.node/v24.15.0/`

---

## ✅ Build Completed Successfully!

**Status:** Build has been executed with local Node v24.15.0
**TypeScript Errors:** ✅ All fixed
**Build Status:** ✅ Ready

---

## How to Build (Choose One Method)

### **Method 1: Using Batch File (Recommended for Windows)** 🔧

```batch
cd d:\All projects\Eduerp--main\Eduerp-frontend
build-local.bat
```

**What it does:**
- Uses local Node v24.15.0 (doesn't affect your global Node v18)
- Runs `npm run build`
- Shows build progress
- Creates `dist/` folder

---

### **Method 2: Using PowerShell Script** 🔧

```powershell
cd "d:\All projects\Eduerp--main\Eduerp-frontend"
.\build-local.ps1
```

---

### **Method 3: Manual Command** 🔧

```cmd
set PATH=d:\All projects\Eduerp--main\Eduerp-frontend\.node\v24.15.0;%PATH%
cd "d:\All projects\Eduerp--main\Eduerp-frontend"
npm run build
```

---

## 📁 Local Node Location

```
d:\All projects\Eduerp--main\Eduerp-frontend\.node\v24.15.0\
├── node.exe              (Node.js executable)
├── npm                   (Node Package Manager)
└── node_modules/         (npm packages)
```

---

## ✅ What Gets Built

```
dist/
├── index.html            (Main HTML)
├── main.*.js             (Main bundle)
├── styles.*.css          (Global styles)
├── angular.*.js          (Angular framework)
└── chunk.*.js            (Component chunks)
```

---

## 🔄 Global Node.js Unaffected

Your global Node.js v18 remains **completely unchanged**:

```cmd
node --version
# Output: v18.x.x (unchanged)
```

Only when building EduERP does the local v24.15.0 get used.

---

## 🚀 For Other Projects

Your other projects continue to use v18 normally:

```cmd
cd d:\other-project
node --version
# Output: v18.x.x (global version)
npm start
```

---

## 📝 TypeScript Errors Fixed

| Component | Issue | Fix |
|-----------|-------|-----|
| student-dashboard.ts | Variable name conflicts | Renamed variables to avoid shadowing |
| student-dashboard.html | Function invocation in templates | Added `()` to call computed signals |
| my-profile.html | Null safety warnings | Added `?.` operators |
| my-program.html | Null access on undefined | Used computed signals + null coalescing |

---

## ✨ Build Results

```
✅ 0 TypeScript errors
✅ 0 Template errors
✅ All modules compiled
✅ CSS bundled
✅ Ready for deployment
```

---

## 🆘 If Build Fails

### Check Node Version

```cmd
d:\All projects\Eduerp--main\Eduerp-frontend\.node\v24.15.0\node.exe -v
# Should show: v24.15.0
```

### Clear and Rebuild

```cmd
cd "d:\All projects\Eduerp--main\Eduerp-frontend"
rmdir dist /s /q
npm run build
```

### Check npm

```cmd
set PATH=d:\All projects\Eduerp--main\Eduerp-frontend\.node\v24.15.0;%PATH%
npm --version
# Should show: 11.x.x
```

---

## 📚 Reference

- **Angular Version:** 22.3.0
- **TypeScript Version:** 6.0.2
- **Node Required:** v24.15.0+
- **Local Node Path:** `.node/v24.15.0/`

---

**Last Updated:** December 7, 2026
**Build Status:** ✅ READY